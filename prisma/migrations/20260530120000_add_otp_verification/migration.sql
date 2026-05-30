-- CreateEnum
CREATE TYPE "OtpType" AS ENUM ('REGISTRATION', 'LOGIN', 'FORGOT_PASSWORD', 'BANK_VERIFICATION', 'CHANGE_PHONE', 'WALLET_VERIFICATION');

-- AlterTable
ALTER TABLE "User" ADD COLUMN "isPhoneVerified" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "OtpVerification" (
    "id" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "otpType" "OtpType" NOT NULL,
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "lockedUntil" TIMESTAMP(3),
    "metadata" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OtpVerification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OtpRateLimit" (
    "id" TEXT NOT NULL,
    "identifier" TEXT NOT NULL,
    "identifierType" TEXT NOT NULL,
    "otpRequestCount" INTEGER NOT NULL DEFAULT 0,
    "lastOtpSentAt" TIMESTAMP(3),
    "blockedUntil" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OtpRateLimit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OtpVerification_sessionId_key" ON "OtpVerification"("sessionId");

-- CreateIndex
CREATE INDEX "OtpVerification_phone_otpType_verified_createdAt_idx" ON "OtpVerification"("phone", "otpType", "verified", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "OtpRateLimit_identifier_identifierType_key" ON "OtpRateLimit"("identifier", "identifierType");
