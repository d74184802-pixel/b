-- Reconcile only accounts with stakes predating the winnings counter.
-- Lifetime game profit less outgoing funds is a conservative lower bound.
-- Taking the greater balance preserves tracked wins and avoids adding them twice.
BEGIN;
LOCK TABLE "User" IN SHARE ROW EXCLUSIVE MODE;
WITH cutoff AS (
  SELECT finished_at AT TIME ZONE 'UTC' AS at FROM "_prisma_migrations"
  WHERE migration_name = '20261208120000_withdrawable_winnings'
    AND finished_at IS NOT NULL AND rolled_back_at IS NULL
), games AS (
  SELECT "userId", "createdAt" AS placed, "winAmount"::numeric - amount::numeric AS net FROM "Bet"
  UNION ALL
  SELECT "userId", "createdAt", payout::numeric - amount::numeric FROM "InstantBet"
  UNION ALL
  SELECT "userId", "placedAt", payout::numeric - amount::numeric FROM "AviatorBet"
), profit AS (
  SELECT "userId", sum(net) AS earned FROM games CROSS JOIN cutoff
  GROUP BY "userId" HAVING bool_or(placed < cutoff.at)
), outflows AS (
  SELECT "userId",amount::numeric AS amount FROM "WithdrawalRequest" WHERE status <> 'REJECTED'
  UNION ALL
  SELECT "fromUserId",amount::numeric FROM "Transfer"
), spent AS (
  SELECT "userId",sum(amount) AS amount FROM outflows GROUP BY "userId"
), eligible AS (
  SELECT p."userId",round(p.earned-coalesce(s.amount,0),2) AS amount
  FROM profit p LEFT JOIN spent s USING ("userId")
)
UPDATE "User" u SET "withdrawableWinnings"=least(u.balance,e.amount::float8)
FROM eligible e WHERE u.id=e."userId" AND least(u.balance,e.amount::float8)>u."withdrawableWinnings";
COMMIT;
