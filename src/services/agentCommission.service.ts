import { setWalletMovement } from "./walletMovement.service";
import { Prisma } from "@prisma/client";

export const treasuryWalletId = "system-treasury";

export class InsufficientCommissionFunds extends Error {}

type Recipient =
  | { kind: "Recharge"; agentId: string; ownerId: string }
  | { kind: "Withdrawal"; ownerId: string };

// Called inside the approval transaction after its conditional PENDING claim.
export async function payAgentCommission(
  tx: Prisma.TransactionClient, recipient: Recipient, requestId: string, principal: number,
) {
  const amount = new Prisma.Decimal(principal).times("0.025")
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toNumber();
  const debit = await tx.systemWallet.updateMany({
    where: { id: treasuryWalletId, balance: { gte: amount } },
    data: { balance: { decrement: amount } },
  });
  if (!debit.count) throw new InsufficientCommissionFunds("System wallet has insufficient commission funds");

  await setWalletMovement(tx, `${recipient.kind.toUpperCase()}_COMMISSION`, requestId);
  if (recipient.kind === "Recharge") {
    await tx.agent.update({ where: { id: recipient.agentId }, data: { currentBalance: { increment: amount } } });
  } else {
    await tx.user.update({ where: { id: recipient.ownerId }, data: { balance: { increment: amount } } });
  }

  // The database trigger journals the treasury debit in this transaction.
  const journal = await tx.systemWalletEntry.findFirstOrThrow({
    where: {walletId: treasuryWalletId}, orderBy: {id: "desc"}, select: {id: true},
  });
  const entry = await tx.systemWalletEntry.update({
    where: {id: journal.id}, data: {kind: `${recipient.kind} commission: ${requestId}`},
  });
  await tx.auditLog.create({ data: {
    userId: recipient.ownerId, role: recipient.kind === "Recharge" ? "Agent" : "WITHDRAW_AGENT",
    action: "Agent commission", resource: requestId,
    metadata: JSON.stringify({ amount, principal, source: recipient.kind, walletEntryId: entry.id }),
  } });
}