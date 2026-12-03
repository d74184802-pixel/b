BEGIN;
CREATE TABLE "SystemWalletEntry" (
  id SERIAL PRIMARY KEY, "walletId" TEXT NOT NULL, amount DOUBLE PRECISION NOT NULL,
  "balanceAfter" DOUBLE PRECISION NOT NULL, kind TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "SystemWalletEntry_walletId_createdAt_idx" ON "SystemWalletEntry" ("walletId","createdAt");
LOCK TABLE "SystemWallet" IN SHARE ROW EXCLUSIVE MODE;
INSERT INTO "SystemWalletEntry" ("walletId",amount,"balanceAfter",kind)
  SELECT id,0,balance,'Opening balance' FROM "SystemWallet";
CREATE FUNCTION record_system_wallet_change() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO "SystemWalletEntry" ("walletId",amount,"balanceAfter",kind) VALUES (NEW.id,NEW.balance,NEW.balance,'Wallet created');
  ELSIF NEW.balance IS DISTINCT FROM OLD.balance THEN
    INSERT INTO "SystemWalletEntry" ("walletId",amount,"balanceAfter",kind) VALUES (NEW.id,NEW.balance-OLD.balance,NEW.balance,'Balance change');
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER system_wallet_history AFTER INSERT OR UPDATE OF balance ON "SystemWallet" FOR EACH ROW EXECUTE FUNCTION record_system_wallet_change();
COMMIT;