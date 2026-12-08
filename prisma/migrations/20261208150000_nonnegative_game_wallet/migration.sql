-- Enforce new writes while retaining any pre-existing deficit for reconciliation.
ALTER TABLE "SystemWallet" ADD CONSTRAINT game_wallet_nonnegative
CHECK (id NOT LIKE 'house-wallet%' OR balance >= 0) NOT VALID;
