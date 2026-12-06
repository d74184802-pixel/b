import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma";

export const outstanding = ["PENDING_PAYMENT","PAYMENT_SUBMITTED","UNDER_VERIFICATION"] as const;
export const paymentFields = { id:true, requestId:true, agentId:true, amount:true, paymentUpi:true, paymentQr:true, status:true, expiresAt:true } as const;
export class RechargeError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
export async function allocateRecharge(userId:string, amount:number) {
  return prisma.$transaction(async tx => {
    // Serialize allocation decisions across processes, including simultaneous retries.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(17422041)`;
    const same = await tx.addMoneyRequest.findFirst({where:{userId,status:"PENDING_PAYMENT",expiresAt:{gt:new Date()}},select:paymentFields});
    if (same) {
      if (same.amount !== amount) throw new RechargeError(409,"Finish your current recharge first");
      return same;
    }
    const agents = await tx.$queryRaw<{id:string;upiId:string;qrUrl:string|null}[]>`
      SELECT a.id,a."upiId",a."qrUrl" FROM "Agent" a JOIN "User" u ON u.id=a."userId"
      CROSS JOIN LATERAL (SELECT count(*) n, COALESCE(sum(amount),0) reserved FROM "AddMoneyRequest" r
        WHERE r."agentId"=a.id AND (r.status IN ('PAYMENT_SUBMITTED','UNDER_VERIFICATION')
          OR (r.status='PENDING_PAYMENT' AND r."expiresAt">(clock_timestamp() AT TIME ZONE 'UTC')))) load
      WHERE u.id<>${userId} AND u.role='Agent' AND u."accountStatus"='ACTIVE'
        AND a."upiId" ~* '^[a-z0-9._-][a-z0-9._-]{1,255}@[a-z]{2,64}$'
        AND a."upiId" <> ('agent-' || right(u.id,8) || '@upi')
      ORDER BY (a."currentBalance"-load.reserved >= ${amount}) DESC,
        CASE WHEN a."currentBalance"-load.reserved < ${amount} THEN a."currentBalance"-load.reserved END DESC,
        a.available DESC, (a.available AND a."isActive") DESC,
        CASE WHEN NOT (a.available AND a."isActive") THEN a."currentBalance"-load.reserved END DESC,
        load.n, a."lastAssignedAt" NULLS FIRST, a.id LIMIT 1 FOR UPDATE OF a,u`;
    const agent=agents[0];
    if (!agent) throw new RechargeError(409,"No eligible payment agent is available for this recharge");
    const setting=await tx.appSetting.findUnique({where:{key:"rechargeExpiryMinutes"}});
    const minutes=Number(setting?.value ?? 10);
    const request=await tx.addMoneyRequest.create({data:{requestId:randomUUID(),userId,agentId:agent.id,amount,
      status:"PENDING_PAYMENT",paymentUpi:agent.upiId,paymentQr:agent.qrUrl,expiresAt:new Date(Date.now()+minutes*60000)},select:paymentFields});
    await tx.agent.update({where:{id:agent.id},data:{lastAssignedAt:new Date()}});
    await tx.auditLog.create({data:{userId,action:"Recharge assigned",resource:request.id,metadata:JSON.stringify({agentId:agent.id,amount})}});
    return request;
  });
}

export async function submitRecharge(userId:string,id:string,utr:string) {
  return prisma.$transaction(async tx=>{
    await tx.$queryRaw`SELECT id FROM "AddMoneyRequest" WHERE id=${id} AND "userId"=${userId} FOR UPDATE`;
    const row=await tx.addMoneyRequest.findFirst({where:{id,userId}});
    if (!row) throw new RechargeError(404,"Recharge not found");
    if (row.transactionId===utr && ["PAYMENT_SUBMITTED","UNDER_VERIFICATION","APPROVED"].includes(row.status)) return row;
    if (row.status!=="PENDING_PAYMENT" || !row.expiresAt || row.expiresAt.getTime()<=Date.now())
      throw new RechargeError(409,"This recharge is no longer accepting payments");
    const result=await tx.addMoneyRequest.update({where:{id},data:{transactionId:utr,submittedAt:new Date(),status:"PAYMENT_SUBMITTED"}});
    await tx.auditLog.create({data:{userId,action:"Recharge payment submitted",resource:id}});
    return result;
  });
}

export async function cancelRecharge(userId: string, id: string) {
  await prisma.$transaction(async tx => {
    const cancelled = await tx.addMoneyRequest.updateMany({
      where: { id, userId, status: "PENDING_PAYMENT", expiresAt: { gt: new Date() } },
      data: { status: "CANCELLED" },
    });
    if (!cancelled.count) {
      const request = await tx.addMoneyRequest.findFirst({ where: { id, userId }, select: { status: true } });
      if (!request) throw new RechargeError(404, "Recharge not found");
      if (request.status === "CANCELLED") return;
      throw new RechargeError(409, "Only an unpaid recharge within its payment window can be cancelled");
    }
    await tx.auditLog.create({ data: { userId, resource: id, action: "Recharge cancelled" } });
  });
}
