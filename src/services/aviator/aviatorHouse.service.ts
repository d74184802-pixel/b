import type { Prisma } from "@prisma/client";
import { roundMoney } from "../../utils/winFee";
import { adjustSystemWallet } from "../referralCommission.service";

/**
 * Aviator house pool: stake collected when the bet was placed, net payout on cash-out,
 * win fee retained by the house (already excluded from net payout).
 *
 * loss:  stake − 0 + 0 = +stake
 * win:   stake − netPayout + winFee  (e.g. 100 − 180 + 20 = −60 for 2×)
 */
export async function applyAviatorHouseSettlement(
  tx: Prisma.TransactionClient,
  input: { stake: number; netPayout: number; winFee?: number }
): Promise<void> {
  const winFee = input.winFee ?? 0;
  const delta = roundMoney(input.stake - input.netPayout + winFee);
  await adjustSystemWallet(tx, delta);
}
