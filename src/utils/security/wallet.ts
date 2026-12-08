import { Prisma } from "@prisma/client";
import { prisma } from "../../config/prisma";

export class WalletOperationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WalletOperationError";
  }
}

export function winningsUsedForStake(balance: number, winnings: number, stake: number) {
  const ordinaryPaise = Math.max(0, Math.round(balance * 100) - Math.round(winnings * 100));
  return Math.max(0, Math.round(stake * 100) - ordinaryPaise) / 100;
}

export const debitUserBalance = async (
  tx: Prisma.TransactionClient,
  userId: string,
  amount: number
) => {
  if (amount <= 0) {
    throw new WalletOperationError("Invalid debit amount");
  }

  await tx.$queryRaw`SELECT id FROM "User" WHERE id=${userId} FOR UPDATE`;
  const before = await tx.user.findUnique({
    where: { id: userId },
    select: { balance: true, withdrawableWinnings: true },
  });
  if (!before || before.balance < amount) {
    throw new WalletOperationError("Insufficient balance");
  }

  const winningsStake = winningsUsedForStake(before.balance, before.withdrawableWinnings, amount);
  const user = await tx.user.update({
    where: { id: userId },
    data: {
      balance: { decrement: amount },
      withdrawableWinnings: { decrement: winningsStake },
    },
    select: { id: true, balance: true, role: true },
  });
  return { ...user, winningsStake };
};

export const returnedWinnings = (stake: number, winningsStake: number | null, payout: number) => {
  const returnedStake = Math.min(payout, winningsStake ?? 0);
  return Math.round((returnedStake + Math.max(0, payout - stake)) * 100) / 100;
};

export const creditUserBalance = async (
  tx: Prisma.TransactionClient,
  userId: string,
  amount: number,
  winnings = 0
) => {
  if (amount <= 0) {
    throw new WalletOperationError("Invalid credit amount");
  }

  return tx.user.update({
    where: { id: userId },
    data: { balance: { increment: amount }, withdrawableWinnings: { increment: winnings } },
    select: { id: true, balance: true, role: true },
  });
};

export const hasPendingWithdrawal = async (userId: string): Promise<boolean> => {
  const pending = await prisma.withdrawalRequest.findFirst({
    where: { userId, status: "PENDING" },
    select: { id: true },
  });

  return Boolean(pending);
};
