import { Response } from "express";
import { Role } from "@prisma/client";
import { prisma } from "../config/prisma";
import { checkAndActivateReferralCode } from "../services/referral.service";
import type { AuthRequest } from "../middleware/auth.middleware";
import {
  WalletOperationError,
  debitUserBalance,
} from "../utils/security/wallet";

export const placeBet = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.userId;
    const secureBet = req.secureBet;

    if (!userId || !secureBet) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    if (req.user?.role !== Role.USER) {
      return res.status(403).json({ message: "Only users can place bets" });
    }

    const { type, color, number, amount, roundId } = secureBet;

    const userBefore = await prisma.user.findUnique({
      where: { id: userId },
      select: { balance: true },
    });

    if (userBefore && userBefore.balance >= 100) {
      await checkAndActivateReferralCode(userId);
    }

    const qualifyingBetCountBefore = await prisma.bet.count({
      where: { userId, amount: { gt: 100 } },
    });

    const result = await prisma.$transaction(async (tx) => {
      const user = await debitUserBalance(tx, userId, amount);

      const bet = await tx.bet.create({
        data: {
          userId,
          type,
          color,
          number,
          amount,
          roundId,
          status: "PENDING",
          winAmount: 0,
        },
      });

      return { bet, balance: user.balance };
    });

    await checkAndActivateReferralCode(userId, {
      betAmount: amount,
      qualifyingBetCountBefore,
    });

    res.json({
      bet: result.bet,
      balance: result.balance,
    });
  } catch (error) {
    if (error instanceof WalletOperationError) {
      return res.status(400).json({ message: error.message });
    }

    res.status(500).json({ message: "Server Error" });
  }
};
