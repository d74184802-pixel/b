CREATE TYPE "AddMoneyStatus" AS ENUM ('PENDING', 'CONFIRMED', 'REJECTED', 'EXPIRED');

CREATE TABLE "Agent" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "upiId" TEXT NOT NULL,
    "currentBalance" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Agent_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AddMoneyRequest" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "transactionId" TEXT NOT NULL,
    "screenshotUrl" TEXT,
    "status" "AddMoneyStatus" NOT NULL DEFAULT 'PENDING',
    "remarks" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AddMoneyRequest_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AddMoneyRequest_requestId_key" ON "AddMoneyRequest"("requestId");
CREATE UNIQUE INDEX "AddMoneyRequest_transactionId_key" ON "AddMoneyRequest"("transactionId");
CREATE INDEX "AddMoneyRequest_userId_createdAt_idx" ON "AddMoneyRequest"("userId", "createdAt");
CREATE INDEX "AddMoneyRequest_agentId_status_createdAt_idx" ON "AddMoneyRequest"("agentId", "status", "createdAt");

ALTER TABLE "AddMoneyRequest" ADD CONSTRAINT "AddMoneyRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AddMoneyRequest" ADD CONSTRAINT "AddMoneyRequest_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "Agent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
