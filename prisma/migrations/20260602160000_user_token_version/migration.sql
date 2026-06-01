-- Single active session per account: JWT must match User.tokenVersion
ALTER TABLE "User" ADD COLUMN "tokenVersion" INTEGER NOT NULL DEFAULT 0;
