ALTER TABLE "Bet" ADD COLUMN "game" TEXT NOT NULL DEFAULT 'FAST_PARITY';

CREATE TABLE "TimedColorRound" (
    "id" TEXT NOT NULL,
    "game" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "resultNumber" INTEGER,
    "resultColor" TEXT,
    "settledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TimedColorRound_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Bet_userId_game_createdAt_idx" ON "Bet"("userId", "game", "createdAt");
CREATE INDEX "Bet_game_roundId_status_idx" ON "Bet"("game", "roundId", "status");
CREATE INDEX "TimedColorRound_game_status_endsAt_idx" ON "TimedColorRound"("game", "status", "endsAt");
