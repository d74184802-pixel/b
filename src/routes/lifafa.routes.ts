import { setWalletMovement } from "../services/walletMovement.service";
import { randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../config/prisma";
import { authMiddleware, type AuthRequest } from "../middleware/auth.middleware";
import { treasuryWalletId } from "../services/agentCommission.service";
import { creditUserBalance } from "../utils/security/wallet";

export const lifafaAdmin = Router();
export const lifafa = Router();
const createInput = z.object({ requestId:z.string().uuid(), slots:z.number().int().positive().max(1000000), paise:z.number().int().positive().max(1000000000) });
class Conflict extends Error {}
lifafaAdmin.post("/", async (req:AuthRequest,res,next)=>{
  const input=createInput.safeParse(req.body);
  if(!input.success || input.data.paise % input.data.slots !== 0) return res.status(400).json({message:"Choose an amount that splits equally to the paise."});
  const {requestId,slots,paise}=input.data;
  const creator=req.user!.userId;
  try {
    const id=await prisma.$transaction(async tx=>{
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${requestId}))`;
      const existing=await tx.lifafa.findUnique({where:{requestId}});
      if(existing){
        if(existing.creator!==creator || existing.slots!==slots || existing.paise!==paise) throw new Conflict("Creation reference already used.");
        return existing.id;
      }
      const amount=paise/100;
      const debit=await tx.systemWallet.updateMany({where:{id:treasuryWalletId,balance:{gte:amount}},data:{balance:{decrement:amount}}});
      if(!debit.count) throw new Conflict("Insufficient system balance.");
      const wallet=await tx.systemWallet.findUniqueOrThrow({where:{id:treasuryWalletId}});
      const envelope=await tx.lifafa.create({data:{id:randomUUID(),requestId,creator,slots,paise}});
      await tx.systemWalletEntry.create({data:{walletId:treasuryWalletId,amount:-amount,balanceAfter:wallet.balance,kind:"Lifafa "+envelope.id}});
      return envelope.id;
    });
    res.json({id});
  }catch(e){if(e instanceof Conflict)return res.status(409).json({message:e.message});next(e);}
});
lifafaAdmin.get("/",async(req,res)=>{
  const page=z.coerce.number().int().min(1).max(100000).safeParse(req.query.page??1);
  if(!page.success)return res.sendStatus(400);
  const rows=await prisma.lifafa.findMany({orderBy:[{expiresAt:"desc"},{id:"desc"}],skip:(page.data-1)*20,take:21,
    select:{id:true,slots:true,claimed:true,paise:true,expiresAt:true,cancelledAt:true}});
  res.set("Cache-Control","no-store").json({entries:rows.slice(0,20),more:rows.length>20});
});
lifafaAdmin.post("/:id/cancel",async(req:AuthRequest,res,next)=>{
  const id=String(req.params.id);
  try{
    await prisma.$transaction(async tx=>{
      await tx.$queryRaw`SELECT id FROM "Lifafa" WHERE id=${id} FOR UPDATE`;
      const item=await tx.lifafa.findUnique({where:{id}});
      if(!item)throw new Conflict("Lifafa not found.");
      if(item.cancelledAt)return;
      if(item.slots===item.claimed)throw new Conflict("Lifafa fully claimed.");
      const refund=(item.paise/item.slots)*(item.slots-item.claimed)/100;
      await tx.lifafa.update({where:{id},data:{cancelledAt:new Date()}});
      const wallet=await tx.systemWallet.update({where:{id:treasuryWalletId},data:{balance:{increment:refund}}});
      await tx.systemWalletEntry.create({data:{walletId:wallet.id,amount:refund,balanceAfter:wallet.balance,kind:"Lifafa cancelled "+id}});
      await tx.auditLog.create({data:{userId:req.user!.userId,action:"Lifafa cancelled",resource:id,metadata:JSON.stringify({refund})}});
    });
    res.sendStatus(204);
  }catch(e){if(e instanceof Conflict)return res.status(409).json({message:e.message});next(e);}
});
lifafa.use(authMiddleware);
lifafa.get("/:id",async(req:AuthRequest,res)=>{
  const item=await prisma.lifafa.findUnique({where:{id:String(req.params.id)},include:{claims:{where:{userId:req.user!.userId},select:{userId:true}}}});
  if(!item)return res.status(404).json({message:"Lifafa not found."});
  const status=item.claims.length?"claimed":item.cancelledAt?"cancelled":item.claimed===item.slots?"full":item.expiresAt.getTime()<=Date.now()?"expired":"open";
  res.set("Cache-Control","private, no-store").json({status});
});
lifafa.post("/:id/claim",async(req:AuthRequest,res,next)=>{
  const id=String(req.params.id),userId=req.user!.userId;
  try{
    const credited=await prisma.$transaction(async tx=>{
      await tx.$queryRaw`SELECT id FROM "Lifafa" WHERE id=${id} FOR UPDATE`;
      const prior=await tx.lifafaClaim.findUnique({where:{lifafaId_userId:{lifafaId:id,userId}}});
      if(prior)return prior.amount;
      const rows=await tx.$queryRaw<{share:number}[]>`UPDATE "Lifafa" SET claimed=claimed+1 WHERE id=${id} AND "cancelledAt" IS NULL AND claimed<slots AND "expiresAt">clock_timestamp() AT TIME ZONE 'UTC' RETURNING (paise/slots) AS share`;
      if(!rows.length)throw new Conflict("Lifafa is no longer available.");
      const amount=rows[0].share/100;
      await setWalletMovement(tx, "LIFAFA_CLAIM", id);
      const wallet=await creditUserBalance(tx,userId,amount);
      await tx.lifafaClaim.create({data:{lifafaId:id,userId,amount,balanceAfter:wallet.balance}});
      await tx.auditLog.create({data:{userId,action:"Lifafa claimed",resource:id,metadata:JSON.stringify({amount,balanceAfter:wallet.balance})}});
      return amount;
    });
    res.set("Cache-Control","private, no-store").json({amount:credited});
  }catch(e){if(e instanceof Conflict)return res.status(409).json({message:e.message});next(e);}
});
