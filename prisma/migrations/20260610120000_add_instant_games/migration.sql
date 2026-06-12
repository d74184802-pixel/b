-- CreateEnum
CREATE TYPE "InstantGameType" AS ENUM ('BOMB', 'DICE', 'PLINKO', 'WHEEL');

-- CreateTable
CREATE TABLE "InstantBet" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "game" "InstantGameType" NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "choice" JSONB NOT NULL,
    "outcome" JSONB NOT NULL,
    "status" TEXT NOT NULL,
    "grossWin" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "payout" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InstantBet_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "InstantBet_userId_game_createdAt_idx" ON "InstantBet"("userId", "game", "createdAt");

-- CreateIndex
CREATE INDEX "InstantBet_game_createdAt_idx" ON "InstantBet"("game", "createdAt");

-- AddForeignKey
ALTER TABLE "InstantBet" ADD CONSTRAINT "InstantBet_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
