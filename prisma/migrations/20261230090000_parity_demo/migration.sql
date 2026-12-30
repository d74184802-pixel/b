CREATE TABLE "ParityDemoRound" (
  period INTEGER PRIMARY KEY,
  automatic INTEGER NOT NULL CHECK (automatic BETWEEN 0 AND 9),
  "overrideNumber" INTEGER CHECK ("overrideNumber" BETWEEN 0 AND 9),
  revision INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE "ParityDemoBet" (
  id TEXT PRIMARY KEY,
  "userId" TEXT NOT NULL,
  period INTEGER NOT NULL REFERENCES "ParityDemoRound"(period) ON UPDATE CASCADE,
  choice TEXT NOT NULL CHECK (choice ~ '^([0-9]|RED|GREEN|VIOLET)$'),
  points INTEGER NOT NULL CHECK (points BETWEEN 1 AND 10000),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "ParityDemoBet_userId_period_idx" ON "ParityDemoBet"("userId",period);
CREATE INDEX "ParityDemoBet_period_createdAt_idx" ON "ParityDemoBet"(period,"createdAt");
