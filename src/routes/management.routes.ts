import { Router } from "express";
import { InstantGameType, Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../config/prisma";
import type { AuthRequest } from "../middleware/auth.middleware";
import { instantGameToWallet, getSystemWalletId, SYSTEM_WALLET_GAMES } from "../services/systemWallet.service";

const router = Router();
const treasury = "system-treasury";
const roles = { Users: "USER", Agents: "Agent", "Withdrawal Agents": "WITHDRAW_AGENT", Admin: "ADMIN" } as const;
const diary = Prisma.sql`
SELECT id, "createdAt" AS at, "userId" AS owner, (SELECT COALESCE(a."userId",a.id) FROM "Agent" a WHERE a.id = "agentId") AS peer, 'Recharge' AS kind, amount, status::text FROM "AddMoneyRequest"
UNION ALL SELECT id,"createdAt","userId","withdrawalAgentId",'Withdrawal',amount,status FROM "WithdrawalRequest"
UNION ALL SELECT id,"createdAt","fromUserId","toUserId",'Transfer',amount,'Completed' FROM "Transfer"
UNION ALL SELECT id,"createdAt","referrerId","referredUserId",'Commission',commission,'Completed' FROM "ReferralCommission"
UNION ALL SELECT id,"createdAt","userId",NULL,game,amount,status FROM "Bet"
UNION ALL SELECT id,"createdAt","userId",NULL,game::text,amount,status FROM "InstantBet"
UNION ALL SELECT id,"placedAt","userId",NULL,'AVIATOR',amount,status FROM "AviatorBet"
UNION ALL SELECT id,"createdAt","userId",resource,action,CASE WHEN action IN ('Generate','Wallet transfer','Add Balance','Remove Balance') THEN (metadata::jsonb->>'amount')::float END,'Completed' FROM "AuditLog" WHERE action NOT LIKE '%VIEW'
`;
router.get("/diary", async (req,res) => {
  const q=z.object({page:z.coerce.number().int().min(1).max(1000000).default(1), owner:z.string().optional(),kind:z.string().optional()}).parse(req.query);
  res.json(await prisma.$queryRaw`SELECT * FROM (${diary}) d WHERE true ${q.owner ? Prisma.sql`AND (owner = ${q.owner} OR peer = ${q.owner})` : Prisma.empty} ${q.kind ? Prisma.sql`AND kind = ${q.kind}` : Prisma.empty} ORDER BY at DESC,id DESC LIMIT 30 OFFSET ${(q.page-1)*30}`);
});
router.get("/wallet-history",async(req,res)=>{
  const q=z.object({page:z.coerce.number().int().positive().default(1)}).parse(req.query);
  res.json(await prisma.systemWalletEntry.findMany({where:{walletId:treasury},orderBy:{id:"desc"},skip:(q.page-1)*30,take:30}));
});
router.get("/overview", async (_req,res) => {
  const [wallets,users,agents,recharge,withdrawal,commission,days] = await Promise.all([
    prisma.systemWallet.findMany({where:{id:{in:SYSTEM_WALLET_GAMES.map(getSystemWalletId)}}}),
    prisma.user.count({where:{role:"USER"}}), prisma.user.count({where:{role:{in:["Agent","WITHDRAW_AGENT"]}}}),
    prisma.addMoneyRequest.aggregate({where:{status:"CONFIRMED"},_sum:{amount:true}}),
    prisma.withdrawalRequest.aggregate({where:{paymentConfirmed:true},_sum:{amount:true}}),
    prisma.referralCommission.aggregate({_sum:{commission:true}}),
    prisma.$queryRaw`SELECT to_char(("updatedAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD') AS day, SUM(amount) AS amount FROM "AddMoneyRequest" WHERE status='CONFIRMED' GROUP BY 1 ORDER BY 1 DESC`,
  ]);
  const withdrawalsByDay = await prisma.$queryRaw<{day:string;amount:number}[]>`SELECT to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD') AS day, SUM(amount) AS amount FROM "WithdrawalRequest" WHERE "paymentConfirmed" GROUP BY 1 ORDER BY 1 DESC`;
  res.json({withdrawalsByDay,wallets,balance:(await prisma.systemWallet.findUnique({where:{id:treasury}}))?.balance??0,users,agents,recharge:recharge._sum.amount??0,withdrawal:withdrawal._sum.amount??0,commission:commission._sum.commission??0,days});
});
function walletForGame(game:string) {
  if (game==="FAST_PARITY") return "color";
  if (game==="PARITY") return "parity";
  if (game==="SAPRE") return "sapre";
  if (game==="AVIATOR") return "aviator";
  const instant=z.nativeEnum(InstantGameType).safeParse(game);
  return instant.success ? instantGameToWallet(instant.data) : null;
}
router.put("/games/:game/balance",async(req:AuthRequest,res)=>{
  const game=String(req.params.game);
  const wallet=walletForGame(game);
  const parsed=z.object({expected:z.number().finite(),balance:z.number().min(0).max(1000000000).multipleOf(0.01)}).strict().safeParse(req.body);
  if(!wallet||!parsed.success)return res.status(400).json({message:"Invalid game or balance"});
  const {expected,balance}=parsed.data;
  const id=getSystemWalletId(wallet);
  const updated=await prisma.$transaction(async tx=>{
    const changed=await tx.systemWallet.updateMany({where:{id,balance:expected},data:{balance}});
    if(changed.count)await tx.auditLog.create({data:{userId:req.user!.userId,action:"Game balance edit",resource:id,metadata:JSON.stringify({game,previous:expected,balance})}});
    return changed.count;
  });
  if(!updated)return res.status(409).json({message:"Game balance changed. Refresh and review the new balance."});
  res.sendStatus(204);
});
router.get("/games",async (_req,res)=>{
  const [colors,instant,aviator,wallets]=await Promise.all([
    prisma.bet.groupBy({by:["game","color","number"],_sum:{amount:true},_count:true}),
    prisma.instantBet.groupBy({by:["game"],_sum:{amount:true},_count:true}),
    prisma.aviatorBet.aggregate({_sum:{amount:true},_count:true}),
    prisma.systemWallet.findMany(),
  ]);
  const balance=(id:string)=>wallets.find(w=>w.id===id)?.balance??0;
  const timed=["FAST_PARITY","PARITY","SAPRE"].map(game=>{
    const rows=colors.filter(r=>r.game===game);
    return {game,balance:balance(getSystemWalletId(walletForGame(game)!)),shared:false,amount:rows.reduce((s,r)=>s+(r._sum.amount??0),0),count:rows.reduce((s,r)=>s+r._count,0),breakdown:rows.map(r=>({label:r.color??String(r.number),amount:r._sum.amount}))};
  });
  res.json([...timed,{game:"AVIATOR",balance:balance(getSystemWalletId("aviator")),count:aviator._count,amount:aviator._sum.amount??0},...Object.values(InstantGameType).map(game=>{
    const r=instant.find(row=>row.game===game);
    return {game,balance:balance("house-wallet-instant-"+game.toLowerCase().replace(/_/g,"-")),count:r?._count??0,amount:r?._sum.amount??0};
  })]);
});
router.get("/accounts",async(req,res)=>{
  const q=z.object({search:z.string().max(100).default(""),type:z.enum(["All Users","Users","Agents","Withdrawal Agents","Admin"]),status:z.enum(["ACTIVE","FROZEN","BLOCKED"]).optional(),page:z.coerce.number().int().positive().default(1)}).parse(req.query);
  const rows=await prisma.user.findMany({where:{role:q.type==="All Users"?undefined:roles[q.type],accountStatus:q.status,OR:[{name:{contains:q.search,mode:"insensitive"}},{phone:{contains:q.search}}]},select:{id:true,role:true,name:true,phone:true,balance:true,accountStatus:true,publicId:true},orderBy:{id:"asc"},take:30,skip:(q.page-1)*30});
  const ids=rows.filter(row=>row.role==="Agent").map(row=>row.id);
  const profiles=ids.length?await prisma.agent.findMany({where:{OR:[{userId:{in:ids}},{id:{in:ids}}]},select:{id:true,userId:true,currentBalance:true}}):[];
  const balances=new Map(profiles.map(p=>[p.userId??p.id,p.currentBalance]));
  res.json(rows.map(row=>({...row,balance:balances.get(row.id)??row.balance})));
});
router.get("/accounts/:id",async(req,res)=>{
  const id=String(req.params.id);
  const [commissions,referred,recharges,agent]=await Promise.all([prisma.referralCommission.aggregate({where:{referrerId:id},_sum:{commission:true}}),prisma.user.count({where:{referredById:id}}),prisma.addMoneyRequest.aggregate({where:{user:{referredById:id},status:"CONFIRMED"},_sum:{amount:true}}),prisma.agent.findFirst({where:{OR:[{userId:id},{id}]},select:{currentBalance:true}})]);
  res.json({commissions:commissions._sum.commission??0,referred,recharges:recharges._sum.amount??0,agentBalance:agent?.currentBalance});
});
router.put("/accounts/:id",async(req:AuthRequest,res)=>{
  const status=z.enum(["ACTIVE","FROZEN","BLOCKED"]).parse(req.body.status);
  const id=String(req.params.id);
  await prisma.$transaction(async tx=>{
    await tx.user.update({where:{id,role:{not:"ADMIN"}},data:{accountStatus:status,tokenVersion:{increment:1}}});
    await tx.auditLog.create({data:{userId:req.user!.userId,action:"Account "+status,resource:id}});
  });
  res.sendStatus(204);
});
const amountSchema = z.number().positive().multipleOf(0.01).max(10000000);
const mutation = z.object({requestId:z.uuid(), amount:amountSchema}).strict();

async function moveFunds(actor:string, requestId:string, amount:number, action:"Generate"|"Add Balance"|"Remove Balance", recipient?:string) {
  const resource = recipient ?? treasury;
  const metadata = JSON.stringify({wallet:treasury,amount});
  try {
    await prisma.$transaction(async tx => {
      await tx.auditLog.create({data:{id:requestId,userId:actor,resource,action,metadata}});
      await tx.systemWallet.upsert({where:{id:treasury},create:{id:treasury,balance:0},update:{}});
      const adding = action === "Add Balance";
      await tx.systemWallet.update({where:{id:treasury,...(adding?{balance:{gte:amount}}:{})},data:{balance:{increment:adding?-amount:amount}}});
      if (!recipient) return;
      const user = await tx.user.findUniqueOrThrow({where:{id:recipient,role:{not:"ADMIN"},accountStatus:"ACTIVE"}});
      const delta = adding ? amount : -amount;
      if(user.role==="Agent"){
        const agent=await tx.agent.findFirstOrThrow({where:{OR:[{userId:recipient},{id:recipient}]}});
        await tx.agent.update({where:{id:agent.id,...(adding?{}:{currentBalance:{gte:amount}})},data:{currentBalance:{increment:delta}}});
      } else {
        await tx.user.update({where:{id:recipient,accountStatus:"ACTIVE",...(adding?{}:{balance:{gte:amount}})},data:{balance:{increment:delta}}});
      }
    });
  } catch(error) {
    if(error instanceof Prisma.PrismaClientKnownRequestError){
      if(error.code==="P2025") return "Insufficient balance or unavailable account";
      if(error.code==="P2002"){
        const prior=await prisma.auditLog.findUnique({where:{id:requestId}});
        if(prior?.userId===actor && prior.resource===resource && prior.action===action && prior.metadata===metadata)return;
        return "Request already used";
      }
    }
    throw error;
  }
}
router.post("/funds",async(req:AuthRequest,res)=>{
  const parsed=mutation.safeParse(req.body);
  if(!parsed.success)return res.status(400).json({message:"Invalid generation request"});
  const err=await moveFunds(req.user!.userId,parsed.data.requestId,parsed.data.amount,"Generate");
  if(err)return res.status(409).json({message:err});
  res.sendStatus(204);
});
router.post("/accounts/:id/balance",async(req:AuthRequest,res)=>{
  const parsed=mutation.extend({action:z.enum(["Add Balance","Remove Balance"])}).safeParse(req.body);
  if(!parsed.success)return res.status(400).json({message:"Invalid balance adjustment"});
  const {requestId,amount,action}=parsed.data;
  const err=await moveFunds(req.user!.userId,requestId,amount,action,String(req.params.id));
  if(err)return res.status(409).json({message:err});
  res.sendStatus(204);
});
export default router;