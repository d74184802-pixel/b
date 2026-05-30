-- Link Agent profiles to User accounts (login identity).
ALTER TABLE "Agent" ADD COLUMN "userId" TEXT;

CREATE UNIQUE INDEX "Agent_userId_key" ON "Agent"("userId");

ALTER TABLE "Agent"
ADD CONSTRAINT "Agent_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "User"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

-- Link existing rows by phone where the user has role Agent.
UPDATE "Agent" AS a
SET "userId" = u."id"
FROM "User" AS u
WHERE a."userId" IS NULL
  AND u."phone" = a."phone"
  AND u."role" = 'Agent';

-- Create profiles for Agent-role users missing an Agent row.
INSERT INTO "Agent" ("id", "userId", "name", "phone", "upiId", "currentBalance", "isActive", "createdAt", "updatedAt")
SELECT
  u."id",
  u."id",
  u."name",
  u."phone",
  CONCAT('agent-', RIGHT(u."id", 8), '@upi'),
  0,
  true,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "User" AS u
WHERE u."role" = 'Agent'
  AND NOT EXISTS (
    SELECT 1
    FROM "Agent" AS a
    WHERE a."userId" = u."id" OR a."phone" = u."phone"
  );
