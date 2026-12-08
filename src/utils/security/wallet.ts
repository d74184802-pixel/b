import { Prisma } from "@prisma/client";
import { prisma } from "../../config/prisma";

export class WalletOperationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WalletOperationError";
  }
}

export const debitUserBalance = async (
  tx: Prisma.TransactionClient,
  userId: string,
  amount: number
) => {
  if (amount <= 0) {
    throw new WalletOperationError("Invalid debit amount");
  }

  const result = await tx.user.updateMany({
    where: {
      id: userId,
      balance: { gte: amount },
    },
    data: {
      balance: { decrement: amount },
    },
  });

  if (result.count === 0) {
    throw new WalletOperationError("Insufficient balance");
  }

  return tx.user.findUniqueOrThrow({
    where: { id: userId },
    select: { id: true, balance: true, role: true },
  });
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
