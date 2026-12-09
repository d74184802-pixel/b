BEGIN;
-- Serialize the snapshot with inserts and balance changes during cutover.
LOCK TABLE "User", "Agent" IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE "WalletMovement" (
  id bigserial PRIMARY KEY,
  "walletType" text NOT NULL,
  "walletId" text NOT NULL,
  "occurredAt" timestamptz(6) NOT NULL DEFAULT clock_timestamp(),
  source text NOT NULL,
  reference text,
  "balanceBefore" numeric NOT NULL,
  "balanceAfter" numeric NOT NULL,
  "winningsBefore" numeric NOT NULL,
  "winningsAfter" numeric NOT NULL
);
CREATE INDEX "WalletMovement_walletType_walletId_id_idx"
  ON "WalletMovement" ("walletType", "walletId", id);
-- Each referenced business operation can affect a wallet once per movement type.
CREATE UNIQUE INDEX "WalletMovement_operation_key"
  ON "WalletMovement" ("walletType", "walletId", source, reference);

INSERT INTO "WalletMovement" ("walletType","walletId",source,"balanceBefore","balanceAfter","winningsBefore","winningsAfter")
SELECT 'USER', id, 'OPENING_SNAPSHOT', balance, balance, "withdrawableWinnings", "withdrawableWinnings" FROM "User"
UNION ALL
SELECT 'AGENT_FLOAT', id, 'OPENING_SNAPSHOT', "currentBalance", "currentBalance", 0, 0 FROM "Agent";

CREATE FUNCTION capture_wallet_movement() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  opening numeric := 0;
  closing numeric := 0;
  old_winnings numeric := 0;
  new_winnings numeric := 0;
  wallet_id text;
  reason text;
  ref text;
  context jsonb;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    wallet_id := OLD.id;
    IF TG_TABLE_NAME = 'User' THEN
      opening := OLD.balance;
      old_winnings := OLD."withdrawableWinnings";
    ELSE
      opening := OLD."currentBalance";
    END IF;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    wallet_id := NEW.id;
    IF TG_TABLE_NAME = 'User' THEN
      closing := NEW.balance;
      new_winnings := NEW."withdrawableWinnings";
    ELSE
      closing := NEW."currentBalance";
    END IF;
  END IF;

  IF TG_OP = 'INSERT' THEN
    context := nullif(current_setting('app.wallet_movement', true), '')::jsonb;
    reason := coalesce(context->>'source', 'ACCOUNT_OPENED');
    ref := context->>'reference';
  ELSIF TG_OP = 'DELETE' THEN
    reason := 'ACCOUNT_CLOSED';
  ELSE
    IF opening = closing AND old_winnings = new_winnings THEN RETURN NULL; END IF;
    context := nullif(current_setting('app.wallet_movement', true), '')::jsonb;
    reason := coalesce(context->>'source', 'BALANCE_ADJUSTMENT');
    ref := context->>'reference';
  END IF;
  INSERT INTO "WalletMovement"
    ("walletType","walletId",source,reference,"balanceBefore","balanceAfter","winningsBefore","winningsAfter")
  VALUES (TG_ARGV[0],wallet_id,reason,ref,opening,closing,old_winnings,new_winnings);
  RETURN NULL;
END;
$$;

CREATE TRIGGER journal_user_balance AFTER INSERT OR UPDATE OR DELETE ON "User"
FOR EACH ROW EXECUTE FUNCTION capture_wallet_movement('USER');
CREATE TRIGGER journal_agent_float AFTER INSERT OR UPDATE OR DELETE ON "Agent"
FOR EACH ROW EXECUTE FUNCTION capture_wallet_movement('AGENT_FLOAT');

CREATE FUNCTION prevent_wallet_history_edit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Wallet history is append-only';
END;
$$;
CREATE TRIGGER immutable_wallet_history BEFORE UPDATE OR DELETE OR TRUNCATE ON "WalletMovement"
FOR EACH STATEMENT EXECUTE FUNCTION prevent_wallet_history_edit();
COMMIT;
