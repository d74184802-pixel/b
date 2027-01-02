import { adminMiddleware } from "../middleware/admin.middleware";
import { Router } from "express";
import { randomInt } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma";
import { authMiddleware,type AuthRequest } from "../middleware/auth.middleware";
import { dashboard,identify,settings,configKey } from "../services/rewards";
import { settingsSchema,istDay } from "../services/rewardRules";
import { setWalletMovement } from "../services/walletMovement.service";

export const rewards=Router();
export const rewardAdmin=Router();
rewardAdmin.use(adminMiddleware);
rewardAdmin.get("/",async (_req,res)=>res.json(await settings(prisma)));
rewardAdmin.put("/",async(req:AuthRequest,res)=>{
  const parsed=settingsSchema.safeParse(req.body);
  if(!parsed.success) return res.status(400).json({message:parsed.error.issues[0].message});
  const value=JSON.stringify(parsed.data);
  await prisma.$transaction(async tx=>{
    await tx.appSetting.upsert({where:{key:configKey},create:{key:configKey,value},update:{value}});
    await tx.auditLog.create({data:{userId:req.user!.userId,action:"REWARD_SETTINGS",metadata:value}});
  });
  res.json(parsed.data);
});

rewards.use(authMiddleware);
rewards.get("/",async(req:AuthRequest,res)=>{
  const state=await prisma.$transaction(tx=>dashboard(tx,req.user!.userId,Date.now()),{isolationLevel:"RepeatableRead",timeout:15000});
  res.set("Cache-Control","private, no-store").json(state);
});
class Refused extends Error {}
rewards.post("/claim",async(req:AuthRequest,res)=>{
  const userId=req.user!.userId;
  const code=req.body?.code;
  try {
    const result=await prisma.$transaction(async tx=>{
      await tx.$queryRaw`SELECT id FROM "User" WHERE id=${userId} FOR UPDATE`;
      const now=Date.now();
      if(req.body?.today!==istDay(now)) throw new Refused("New day started. Refresh rewards.");
      if(!await identify(tx,userId,req,code==="check")) throw new Refused("Check-in unavailable for this device or network.");
      const state=await dashboard(tx,userId,now);
      const {day,config,today}=state;
      let amount=0,period=0,streak=0;
      if(code==="channel"){
        if(state.channel) return {amount:0,balance:state.balance};
      } else if(code==="check"){
        if(!config.enabled || state.checkPaid.some(c=>c.day===day)) throw new Refused("Check-in unavailable or already claimed.");
        if(state.depositRequired) throw new Refused("Complete your first recharge of ₹"+config.minimum+"+ to unlock Daily Check-In rewards.");
        if(day===7 && state.cycleVolume<50) throw new Refused("Complete ₹50 of valid play during this streak.");
        const max=Math.min(config.max,22-state.paidWeek);
        if(day===7 && max<config.min) throw new Refused("Weekly reward cap reached.");
        amount=day===7?randomInt(config.min,max+1):config.days[day-1];
        if(amount+state.paidWeek>22) throw new Refused("Weekly reward cap reached.");
        period=today;
        streak=day;
      } else {
        const task=state.tasks.find(t=>t.code===code);
        if(!task?.ready) throw new Refused("Task incomplete, blocked or already claimed.");
        amount=task.amount;
        period=task.period;
      }
      const required=Math.round(amount*100*(streak?config.checkMultiplier:config.taskMultiplier));
      if(istDay(Date.now())!==today) throw new Refused("Reward expired at midnight.");
      await tx.rewardClaim.create({data:{userId,code,amount,period,streak,required}});
      if(!amount) return {amount,balance:state.balance};
      await setWalletMovement(tx,streak?"DAILY_CHECK_IN":"TASK_REWARD",userId+":"+code+":"+period);
      const updated=await tx.user.update({where:{id:userId},data:{balance:{increment:amount},rewardPocket:{increment:amount}},select:{balance:true}});
      return {amount,balance:updated.balance};
    },{timeout:15000});
    res.json(result);
  } catch(err){
    if(err instanceof Refused) return res.status(409).json({message:err.message});
    if(err instanceof Prisma.PrismaClientKnownRequestError && err.code==="P2002")
      return res.status(409).json({message:"Reward already claimed or linked to another account."});
    throw err;
  }
});
