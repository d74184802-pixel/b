import type { Prisma } from "@prisma/client";
import { roundMoney } from "../../utils/winFee";
import {
  adjustSystemWallet,
  type SystemWalletGame,
} from "../systemWallet.service";

/**
 * House pool settlement: stake collected when the bet was placed, net payout on cash-out,
 * win fee retained by the house (already excluded from net payout).
 */
export async function applyGameHouseSettlement(
  tx: Prisma.TransactionClient,
  game: SystemWalletGame,
  input: { stake: number; netPayout: number; winFee?: number }
): Promise<void> {
  const winFee = input.winFee ?? 0;
  const delta = roundMoney(input.stake - input.netPayout + winFee);
  await adjustSystemWallet(tx, delta, game);
}

export async function applyAviatorHouseSettlement(
  tx: Prisma.TransactionClient,
  input: { stake: number; netPayout: number; winFee?: number }
): Promise<void> {
  await applyGameHouseSettlement(tx, "aviator", input);
}
