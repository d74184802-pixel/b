ALTER TABLE "Agent"
  ADD COLUMN "reportedSecurityDeposit" DECIMAL(12, 2)
  CHECK ("reportedSecurityDeposit" > 0);
