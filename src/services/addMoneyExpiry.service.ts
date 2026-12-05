import { prisma } from "../config/prisma";
import { emitWalletPaymentEvent } from "../socket/socket";

export async function expirePendingAddMoneyRequests() {
  const rows=await prisma.$transaction(async tx=>{
    const expired=await tx.$queryRaw<{id:string;requestId:string;amount:number;userId:string}[]>`
      UPDATE "AddMoneyRequest" SET status='EXPIRED',"updatedAt"=now(),remarks='Payment deadline passed'
      WHERE status='PENDING_PAYMENT' AND "expiresAt"<=(clock_timestamp() AT TIME ZONE 'UTC') RETURNING id,"requestId",amount,"userId"`;
    if(expired.length) await tx.auditLog.createMany({data:expired.map(r=>({userId:r.userId,action:"Recharge expired",resource:r.id}))});
    return expired;
  });
  for(const r of rows) emitWalletPaymentEvent(r.userId,"payment-expired",{...r,status:"EXPIRED"});
}
let timer:NodeJS.Timeout|undefined;
export function startAddMoneyExpiryJob(){
  if(timer)return;
  const run=()=>void expirePendingAddMoneyRequests().catch(()=>console.error("Recharge expiry sweep failed"));
  run();
  timer=setInterval(run,15000);
}
