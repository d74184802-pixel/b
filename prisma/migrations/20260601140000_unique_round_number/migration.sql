-- Deduplicate completed rounds: keep the latest row per roundNumber.
DELETE FROM "GameRound" AS older
USING "GameRound" AS newer
WHERE older."roundNumber" = newer."roundNumber"
  AND older."createdAt" < newer."createdAt";

-- Normalize roundId from round completion time + roundNumber.
UPDATE "GameRound"
SET "roundId" = 'BW-' ||
  to_char("createdAt" AT TIME ZONE 'UTC', 'YYMMDD') || '-' ||
  lpad("roundNumber"::text, 5, '0');

-- Enforce one row per roundNumber.
CREATE UNIQUE INDEX "GameRound_roundNumber_key" ON "GameRound"("roundNumber");
