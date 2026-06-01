-- CreateTable
CREATE TABLE "AviatorRound" (
    "id" TEXT NOT NULL,
    "roundNumber" INTEGER NOT NULL,
    "phase" TEXT NOT NULL,
    "bettingEndsAt" TIMESTAMP(3) NOT NULL,
    "flyingStartedAt" TIMESTAMP(3),
    "crashedAt" TIMESTAMP(3),
    "crashPoint" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AviatorRound_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AviatorBet" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "roundId" TEXT NOT NULL,
    "slot" INTEGER NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "autoCashOut" DOUBLE PRECISION,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "cashOutMultiplier" DOUBLE PRECISION,
    "payout" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "placedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settledAt" TIMESTAMP(3),

    CONSTRAINT "AviatorBet_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AviatorRound_roundNumber_key" ON "AviatorRound"("roundNumber");

-- CreateIndex
CREATE INDEX "AviatorRound_phase_updatedAt_idx" ON "AviatorRound"("phase", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "AviatorBet_userId_roundId_slot_key" ON "AviatorBet"("userId", "roundId", "slot");

-- CreateIndex
CREATE INDEX "AviatorBet_roundId_status_idx" ON "AviatorBet"("roundId", "status");

-- CreateIndex
CREATE INDEX "AviatorBet_userId_placedAt_idx" ON "AviatorBet"("userId", "placedAt");

-- AddForeignKey
ALTER TABLE "AviatorBet" ADD CONSTRAINT "AviatorBet_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AviatorBet" ADD CONSTRAINT "AviatorBet_roundId_fkey" FOREIGN KEY ("roundId") REFERENCES "AviatorRound"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
