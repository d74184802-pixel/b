CREATE TABLE "RewardClaim" (
  "userId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  period INTEGER NOT NULL,
  amount INTEGER NOT NULL,
  required INTEGER NOT NULL,
  streak INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT (clock_timestamp() AT TIME ZONE 'UTC'),
  PRIMARY KEY ("userId",code,period)
);
CREATE TABLE "RewardIdentity" (
  "userId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
  fingerprint TEXT NOT NULL,
  claimed BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY ("userId",fingerprint)
);
CREATE INDEX "RewardIdentity_fingerprint_idx" ON "RewardIdentity"(fingerprint);
CREATE UNIQUE INDEX "reward_identity_owner" ON "RewardIdentity"(fingerprint) WHERE claimed;
ALTER TABLE "User" ADD COLUMN "rewardPocket" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "WithdrawalRequest" ADD COLUMN "rewardDebited" DOUBLE PRECISION NOT NULL DEFAULT 0;

-- Ordinary funds are spent first. A later deposit cannot restore spent bonus eligibility.
CREATE FUNCTION cap_playable_reward() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW."rewardPocket" := LEAST(NEW."rewardPocket", GREATEST(0,round((NEW.balance - NEW."withdrawableWinnings")::numeric,2)));
  RETURN NEW;
END $$;
CREATE TRIGGER reward_pocket_cap BEFORE UPDATE OF balance,"withdrawableWinnings","rewardPocket"
ON "User" FOR EACH ROW WHEN (NEW."rewardPocket" > 0) EXECUTE FUNCTION cap_playable_reward();
