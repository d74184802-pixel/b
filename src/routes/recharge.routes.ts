import proofRoutes from "./rechargeProof.routes";
import { Router } from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import type { AuthRequest } from "../middleware/auth.middleware";
import { allocateRecharge, cancelRecharge, paymentFields, RechargeError, submitRecharge } from "../services/recharge.service";
import { emitAgentAddMoneyRequest } from "../socket/socket";
import { toAgentPendingRequest } from "../utils/agentPendingPayload";
import { prisma } from "../config/prisma";

const router=Router();
router.use(proofRoutes);
router.post("/",async(req:AuthRequest,res)=>{
  const parsed=z.object({amount:z.number().min(250).max(100_000).multipleOf(0.01)}).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({message:"Enter a recharge amount between ₹250 and ₹1,00,000 with up to two decimal places."});
  try { return res.status(201).json(await allocateRecharge(req.user!.userId,parsed.data.amount)); }
  catch(e){ if(e instanceof RechargeError) return res.status(e.status).json({message:e.message}); throw e; }
});
router.get("/current",async(req:AuthRequest,res)=>{
  const row=await prisma.addMoneyRequest.findFirst({where:{userId:req.user!.userId,status:"PENDING_PAYMENT",expiresAt:{gt:new Date()}},select:paymentFields});
  res.set("Cache-Control","no-store").json(row);
});
router.post("/:id/cancel", async (req: AuthRequest, res) => {
  try {
    await cancelRecharge(req.user!.userId, String(req.params.id));
    res.sendStatus(204);
  } catch (error) {
    if (error instanceof RechargeError) return res.status(error.status).json({ message: error.message });
    throw error;
  }
});
router.post("/:id/utr",async(req:AuthRequest,res)=>{
  const parsed=z.object({utr:z.string().trim().regex(/^\d{12}$/)}).strict().safeParse(req.body);
  if(!parsed.success)return res.status(400).json({message:"Enter the 12-digit UPI reference number"});
  try {
    const row=await submitRecharge(req.user!.userId,String(req.params.id),parsed.data.utr);
    if(row.status==="PAYMENT_SUBMITTED"){
      const payload=await prisma.addMoneyRequest.findUniqueOrThrow({where:{id:row.id},include:{agent:{select:{userId:true}},user:{select:{id:true,name:true,phone:true}}}});
      if(payload.agent.userId) emitAgentAddMoneyRequest(payload.agent.userId,toAgentPendingRequest(payload));
    }
    res.json({status:row.status,requestId:row.requestId});
  } catch(e){
    if(e instanceof RechargeError)return res.status(e.status).json({message:e.message});
    if(e instanceof Prisma.PrismaClientKnownRequestError && e.code==="P2002")return res.status(409).json({message:"This UTR has already been submitted"});
    throw e;
  }
});
export default router;
