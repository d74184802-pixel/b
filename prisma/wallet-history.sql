-- Change the public ID here. Run as one read-only query in Neon.
WITH account AS (
  SELECT id, balance, "withdrawableWinnings" FROM "User" WHERE "publicId" = 100073
), wallets AS (
  SELECT 'USER' AS kind, id, balance AS current_balance, "withdrawableWinnings" AS current_winnings FROM account
  UNION ALL
  SELECT 'AGENT_FLOAT', a.id, a."currentBalance", 0
  FROM "Agent" a JOIN account u ON a."userId" = u.id OR (a."userId" IS NULL AND a.id = u.id)
), history AS (
  SELECT m.*, w.current_balance, w.current_winnings,
    lag(m."balanceAfter") OVER chain AS prior_balance,
    lag(m."winningsAfter") OVER chain AS prior_winnings,
    lead(m.id) OVER chain IS NULL AS latest
  FROM wallets w JOIN "WalletMovement" m ON m."walletType" = w.kind AND m."walletId" = w.id
  WINDOW chain AS (PARTITION BY m."walletType", m."walletId" ORDER BY m.id)
)
SELECT id, "walletType", "walletId", "occurredAt" AT TIME ZONE 'Asia/Kolkata' AS time_ist,
       source, reference, "balanceBefore", "balanceAfter" - "balanceBefore" AS change,
       "balanceAfter", "winningsBefore", "winningsAfter" - "winningsBefore" AS winnings_change, "winningsAfter",
       CASE WHEN prior_balance IS NOT NULL AND
              (prior_balance <> "balanceBefore" OR prior_winnings <> "winningsBefore") THEN 'GAP'
            WHEN latest AND ("balanceAfter" <> current_balance::numeric OR
                             "winningsAfter" <> current_winnings::numeric) THEN 'CURRENT BALANCE MISMATCH'
            ELSE 'OK' END AS reconciliation
FROM history ORDER BY id;
