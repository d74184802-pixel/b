-- AlterTable
ALTER TABLE "GameRound" ADD COLUMN "patternFamily" INTEGER;
ALTER TABLE "GameRound" ADD COLUMN "patternPosition" INTEGER;
ALTER TABLE "GameRound" ADD COLUMN "selectedResult" TEXT;
ALTER TABLE "GameRound" ADD COLUMN "overridden" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "GameRound" ADD COLUMN "overrideReason" TEXT;
