ALTER TABLE "User" ADD COLUMN "withdrawableWinnings" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "WithdrawalRequest" ADD COLUMN "winningsDebited" DOUBLE PRECISION NOT NULL DEFAULT 0;

-- Spending consumes ordinary funds first. Later deposits cannot restore spent winnings.
CREATE FUNCTION limit_withdrawable_winnings() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW."withdrawableWinnings" := greatest(0, least(round(NEW."withdrawableWinnings"::numeric,2),round(NEW.balance::numeric,2)));
  RETURN NEW;
END;
$$;
CREATE TRIGGER limit_withdrawable_winnings BEFORE UPDATE OF balance,"withdrawableWinnings" ON "User"
FOR EACH ROW EXECUTE FUNCTION limit_withdrawable_winnings();
