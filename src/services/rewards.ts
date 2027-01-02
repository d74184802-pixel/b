import { Prisma } from "@prisma/client";
import type {Request} from "express";
import {createHmac} from "node:crypto";
import {env} from "../config/env";
import {defaults,settingsSchema,istDay,midnight,streakDay,outstanding,inRewardWindow} from "./rewardRules";

type Db = Prisma.TransactionClient;
export const configKey="reward-settings-v1";
export async function settings(tx:Db) {
  const row=await tx.appSetting.findUnique({where:{key:configKey}});
  return row ? settingsSchema.parse(JSON.parse(row.value)) : defaults;
}

export async function identify(tx:Db,userId:string,req:Request,claim=false) {
  const device=req.get("x-reward-device");
  const ip=req.ip;
  if(claim && (!device || !/^[a-f0-9-]{36}$/i.test(device) || !ip)) return false;
  const upis=await tx.withdrawalRequest.findMany({where:{userId},distinct:["upiId"],select:{upiId:true}});
  const keys=[...(device?["device:"+device]:[]),...(ip?["ip:"+ip]:[]),
    ...upis.map(x=>"upi:"+x.upiId.trim().toLowerCase()).filter(k=>k!=="upi:")];
  const fingerprints=[...new Set(keys.map(k=>createHmac("sha256",env.jwtSecret()).update("reward:"+k).digest("hex")))].sort();
  if(!fingerprints.length) return false;
  await tx.rewardIdentity.createMany({data:fingerprints.map(fingerprint=>({userId,fingerprint})),skipDuplicates:true});
  if(claim) {
    if(await tx.rewardIdentity.findFirst({where:{fingerprint:{in:fingerprints},userId:{not:userId},claimed:true}})) return false;
    await tx.rewardIdentity.updateMany({where:{userId,fingerprint:{in:fingerprints}},data:{claimed:true}});
  }
  return true;
}

export async function related(tx:Db,a:string,b:string) {
  const [row]=await tx.$queryRaw<{blocked:boolean}[]>`
    SELECT EXISTS(SELECT 1 FROM "RewardIdentity" x JOIN "RewardIdentity" y USING(fingerprint)
      WHERE x."userId"=${a} AND y."userId"=${b})
    OR EXISTS(SELECT 1 FROM "WithdrawalRequest" x JOIN "WithdrawalRequest" y
      ON lower(trim(x."upiId"))=lower(trim(y."upiId"))
      WHERE x."userId"=${a} AND y."userId"=${b} AND trim(x."upiId")<>'') AS blocked`;
  return row.blocked;
}

// Each instant wager resolves independently. Group shared rounds before counting stakes.
async function rounds(tx:Db,id:string,since=new Date(0)) {
  return tx.$queryRaw<{at:Date;paise:number}[]>`
    SELECT min("createdAt") AS at,round(sum(amount)::numeric*100)::float8 AS paise
    FROM "Bet" WHERE "userId"=${id} AND status IN ('WIN','LOSS')
    GROUP BY game,"roundId"
    HAVING min("createdAt")>=${since} AND count(distinct upper(color))<=1
      -- One bit per winning digit. Exclude complete coverage, including mixed selections.
      AND bit_or(CASE upper(color) WHEN 'RED' THEN 340 WHEN 'GREEN' THEN 650
        WHEN 'VIOLET' THEN 33 ELSE 1 << number END) <> 1023
    UNION ALL SELECT "createdAt",round(amount::numeric*100)::float8 FROM "InstantBet"
      WHERE "userId"=${id} AND "createdAt">=${since} AND lower(status) IN ('win','loss')
    UNION ALL SELECT min("placedAt"),round(sum(amount)::numeric*100)::float8 FROM "AviatorBet"
      WHERE "userId"=${id} AND status IN ('cashed_out','lost') GROUP BY "roundId" HAVING min("placedAt")>=${since}`;
}
export async function rewardDue(tx:Db,id:string) {
  const claims=await tx.rewardClaim.findMany({where:{userId:id,required:{gt:0}},orderBy:{createdAt:"asc"}});
  if(!claims.length) return 0;
  const bets=await rounds(tx,id,claims[0].createdAt);
  return outstanding([...claims.map(c=>({at:+c.createdAt,paise:c.required})),
    ...bets.map(b=>({at:+b.at,paise:-b.paise}))]);
}
export async function availableReward(tx:Db,id:string,pocket:number) {
  return pocket>0 && inRewardWindow(Date.now()) && await rewardDue(tx,id)===0 ? pocket : 0;
}

export async function dashboard(tx:Db,userId:string,now:number) {
  const today=istDay(now);
  const config=await settings(tx);
  const claims=await tx.rewardClaim.findMany({where:{userId},orderBy:{createdAt:"desc"}});
  const bets=await rounds(tx,userId);
  const deposits=await tx.addMoneyRequest.aggregate({where:{userId,status:"APPROVED"},_max:{amount:true},_count:true});
  const referral=await tx.auditLog.findFirst({where:{userId,action:"FIRST_DEPOSIT_REFERRAL_REWARD"},orderBy:{createdAt:"asc"}});
  const user=await tx.user.findUniqueOrThrow({where:{id:userId},select:{rewardPocket:true,balance:true,referredById:true}});
  const volume=(day:number)=>bets.reduce((s,b)=>s+(+b.at>=midnight(day)&&+b.at<midnight(today+1)?b.paise:0),0)/100;
  const daily=volume(today);
  const checks=claims.filter(c=>c.code==="check");
  const day=streakDay(today,checks[0]);
  const start=today-day+1;
  const highest=deposits._max.amount??0;
  const channel=claims.some(c=>c.code==="channel");
  const blocked=!!user.referredById && await related(tx,userId,user.referredById);
  const starter=[highest,channel?deposits._count:0,bets.filter(b=>b.paise>=1000).length];
  const tasks=[...config.daily,...config.starter].map((task,i)=>{
    const code=i<4?"daily"+i:"starter"+(i-4);
    const period=i<4?today:0;
    const progress=i<4?daily:starter[i-4];
    const paid=claims.find(c=>c.code===code && c.period===period);
    return {...task,amount:paid?.amount??task.amount,code,period,progress,claimed:!!paid,
      ready:!paid && task.enabled && progress>=task.target && (i<4||!blocked)};
  });
  const paidToday=claims.filter(c=>c.period===today && c.code.startsWith("daily")).reduce((s,c)=>s+c.amount,0);
  for(const task of tasks) if(task.code.startsWith("daily") && paidToday+task.amount>96) task.ready=false;
  const cycle=checks.filter(c=>c.period>=start);
  const paidWeek=cycle.reduce((s,c)=>s+c.amount,0);
  const cycleVolume=volume(start);
  const depositRequired=config.requireDeposit && highest<config.minimum;
  const due=outstanding([...claims.map(c=>({at:+c.createdAt,paise:c.required})),...bets.map(b=>({at:+b.at,paise:-b.paise}))]);
  return {today,reset:midnight(today+1),daily,tasks,channel,blocked,config,day,cycleVolume,depositRequired,
    referralPaid:referral?Number(JSON.parse(referral.metadata??"{}").amount??150):null,
    checkPaid:cycle.map(c=>({day:c.streak,amount:c.amount})),paidWeek,
    due,pocket:user.rewardPocket,balance:user.balance};
}
