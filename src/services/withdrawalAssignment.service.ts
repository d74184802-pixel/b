import type { Prisma } from "@prisma/client";

export async function selectWithdrawalAgent(tx: Prisma.TransactionClient, userId: string) {
  // A separate statement lets READ COMMITTED see the previous assignment after waiting.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(17422042)`;
  const [agent] = await tx.$queryRaw<{ id: string }[]>`
    SELECT a.id
    FROM "User" a
    LEFT JOIN (
      SELECT w."withdrawalAgentId", count(*) FILTER (WHERE w.status = 'PENDING') AS pending,
             max(w."createdAt") AS last_assigned
      FROM "WithdrawalRequest" w
      GROUP BY w."withdrawalAgentId"
    ) workload ON workload."withdrawalAgentId" = a.id
    LEFT JOIN LATERAL (
      SELECT max(m."occurredAt") AS last_approved
      FROM "WalletMovement" m
      WHERE m."walletType" = 'USER' AND m."walletId" = a.id
        AND m.source = 'WITHDRAWAL_AGENT_REIMBURSEMENT'
    ) activity ON true
    WHERE a.role = 'WITHDRAW_AGENT' AND a."accountStatus" = 'ACTIVE'
      AND a.id <> ${userId}
    ORDER BY coalesce(workload.pending, 0), activity.last_approved ASC NULLS FIRST,
             workload.last_assigned ASC NULLS FIRST, a.id
    LIMIT 1 FOR SHARE OF a
  `;
  return agent?.id;
}
