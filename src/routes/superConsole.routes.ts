import { Router } from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import type { AuthRequest } from "../middleware/auth.middleware";
import { prisma } from "../config/prisma";
import { assignedSuperAdmin } from "../services/superAdmin.service";
import { setWalletMovement } from "../services/walletMovement.service";
import { treasuryWalletId } from "../services/agentCommission.service";

export const superConsole = Router();
export async function isSuperSession(req: AuthRequest) {
  const u = req.user;
  return !!u && u.role === "ADMIN" && u.adminVerified === true &&
    u.superVerified === true && assignedSuperAdmin(u.userId);
}
superConsole.use(async (req: AuthRequest,res,next) => {
  if (!(await isSuperSession(req))) return res.status(403).json({message:"Super Admin access required"});
  next();
});

const credit = z.object({
  account: z.string().min(1), amount: z.number().positive().max(1000000000).multipleOf(0.01),
  remarks: z.string().trim().min(1).max(250), requestId: z.string().uuid(),
}).strict();
class FundingError extends Error {}
superConsole.post("/credits", async (req: AuthRequest,res) => {
  const {account,amount,remarks,requestId} = credit.parse(req.body);
  const actor = req.user!.userId;
  try {
    await prisma.$transaction(async tx => {
      // Lock even the first submission so simultaneous retries see its committed receipt.
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${requestId},0))`;
      const metadata = JSON.stringify({sender:treasuryWalletId,receiver:account,amount,remarks});
      const existing = await tx.auditLog.findUnique({where:{id:requestId}});
      if (existing) {
        if (existing.action !== "SUPER_ADMIN_CREDIT" || existing.userId !== actor || existing.metadata !== metadata)
          throw new FundingError("Reference already used for a different credit");
        return;
      }
      const user = await tx.user.findUnique({where:{id:account},select:{role:true}});
      if (!user || user.role === "ADMIN") throw new FundingError("Select a user or agent");
      const debit = await tx.systemWallet.updateMany({
        where:{id:treasuryWalletId,balance:{gte:amount}},data:{balance:{decrement:amount}},
      });
      if (!debit.count) throw new FundingError("Insufficient System Wallet balance");
      await setWalletMovement(tx,"SUPER_ADMIN_CREDIT",requestId);
      if (user.role === "Agent") {
        const agent = await tx.agent.findFirst({where:{OR:[{userId:account},{id:account,userId:null}]}});
        if (!agent) throw new FundingError("Agent payment wallet is missing");
        await tx.agent.update({where:{id:agent.id},data:{currentBalance:{increment:amount}}});
      } else {
        await tx.user.update({where:{id:account},data:{balance:{increment:amount}}});
      }
      const entry = await tx.systemWalletEntry.findFirstOrThrow({where:{walletId:treasuryWalletId},orderBy:{id:"desc"}});
      await tx.systemWalletEntry.update({where:{id:entry.id},data:{kind:"SUPER_ADMIN_CREDIT "+requestId}});
      await tx.auditLog.create({data:{id:requestId,userId:actor,action:"SUPER_ADMIN_CREDIT",resource:account,metadata}});
    });
    res.json({requestId});
  } catch (error) {
    if (error instanceof FundingError) return res.status(409).json({message:error.message});
    throw error;
  }
});

superConsole.get("/history", async (req,res) => {
  const {view,owner,page} = z.object({view:z.enum(["ledger","games","activity"]),owner:z.string().optional(),
    page:z.coerce.number().int().positive().max(1000000).default(1)}).parse(req.query);
  const offset = (page-1)*30;
  if (view === "games") {
    const rows = await prisma.$queryRaw`
      SELECT * FROM (
        SELECT id, "userId" AS owner, game, amount AS stake, "winAmount" AS payout, status, "createdAt" AS at FROM "Bet"
        UNION ALL SELECT id,"userId",game::text,amount,payout,status,"createdAt" FROM "InstantBet"
        UNION ALL SELECT id,"userId",'AVIATOR',amount,payout,status,"placedAt" FROM "AviatorBet"
      ) g ${owner ? Prisma.sql`WHERE owner=${owner}` : Prisma.empty}
      ORDER BY at DESC,id DESC LIMIT 30 OFFSET ${offset}`;
    return res.json(rows);
  }
  if (view === "activity") {
    return res.json(await prisma.auditLog.findMany({where:owner?{OR:[{userId:owner},{resource:owner}]}:{},
      select:{id:true,userId:true,action:true,resource:true,createdAt:true},orderBy:[{createdAt:"desc"},{id:"desc"}],skip:offset,take:30}));
  }
  return res.json(await prisma.$queryRaw`
    SELECT * FROM (
      SELECT 'M-'||m.id AS id,m."occurredAt" AS at,m.source,m.reference,m."walletType" AS wallet,
        m."walletId" AS account,u.name,u."publicId",m."balanceBefore" AS previous,m."balanceAfter" AS updated,
        m."balanceAfter"-m."balanceBefore" AS amount,
        coalesce(t."fromUserId",a.metadata::jsonb->>'sender',
          CASE WHEN m.source='RECHARGE' THEN r."agentId" WHEN m."balanceBefore">m."balanceAfter" THEN m."walletId" END) AS sender,
        coalesce(t."toUserId",a.resource,r."userId",CASE WHEN m."balanceAfter">m."balanceBefore" THEN m."walletId" END) AS receiver,
        coalesce(a.metadata::jsonb->>'remarks',t.note,r.remarks) AS remarks
      FROM "WalletMovement" m
      LEFT JOIN "Agent" ag ON m."walletType"='AGENT_FLOAT' AND ag.id=m."walletId"
      LEFT JOIN "User" u ON u.id=coalesce(ag."userId",m."walletId")
      LEFT JOIN "AuditLog" a ON m.source='SUPER_ADMIN_CREDIT' AND a.action=m.source AND a.id=m.reference
      LEFT JOIN "Transfer" t ON m.source='TRANSFER' AND t.id=m.reference
      LEFT JOIN "AddMoneyRequest" r ON m.source='RECHARGE' AND r.id=m.reference
      ${owner ? Prisma.sql`WHERE u.id=${owner}` : Prisma.empty}
      UNION ALL
      SELECT 'S-'||s.id,s."createdAt" AT TIME ZONE 'UTC',s.kind,a.id,'SYSTEM',s."walletId",NULL,NULL,
        (s."balanceAfter"-s.amount)::numeric,s."balanceAfter"::numeric,s.amount::numeric,
        CASE WHEN s.amount<0 THEN s."walletId" END,coalesce(a.resource,CASE WHEN s.amount>0 THEN s."walletId" END),
        a.metadata::jsonb->>'remarks' FROM "SystemWalletEntry" s
      LEFT JOIN "AuditLog" a ON s.kind='SUPER_ADMIN_CREDIT '||a.id AND a.action='SUPER_ADMIN_CREDIT'
      ${owner ? Prisma.sql`WHERE false` : Prisma.empty}
    ) h ORDER BY at DESC,id DESC LIMIT 30 OFFSET ${offset}`);
});
