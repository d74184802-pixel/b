import { Response } from "express";
import { prisma } from "../config/prisma";
import { checkAndActivateReferralCode } from "../services/referral.service";
import { getBotBetsForRound } from "../services/botBets.service";
import { toPublicRoundBet } from "../services/roundBetsFeed.service";
import type { AuthRequest } from "../middleware/auth.middleware";
import {
  emitAdminBetPlaced,
  emitRoundBetPlaced,
} from "../socket/socket";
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

      const profile = await tx.user.findUnique({
        where: { id: userId },
        select: { phone: true },
      });

      return { bet, balance: user.balance, phone: profile?.phone ?? null };
    });

    await checkAndActivateReferralCode(userId, {
      betAmount: amount,
      qualifyingBetCountBefore,
    });

    const publicBet = toPublicRoundBet(
      {
        ...result.bet,
        user: { phone: result.phone ?? "" },
      },
      userId
    );

    emitRoundBetPlaced(publicBet);
    emitAdminBetPlaced();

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

export const getRoundBets = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.userId;
    const roundId = req.params.roundId;

    if (!userId) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    if (!roundId || typeof roundId !== "string") {
      return res.status(400).json({ message: "roundId is required" });
    }

    const bets = await prisma.bet.findMany({
      where: {
        roundId,
        status: "PENDING",
      },
      orderBy: { createdAt: "desc" },
      take: 80,
      include: {
        user: {
          select: { phone: true },
        },
      },
    });

    const realBets = bets.map((bet) => toPublicRoundBet(bet, userId));
    const botBets = getBotBetsForRound(roundId).map((bet) => ({
      ...bet,
      isMe: false,
    }));
    const merged = [...realBets, ...botBets].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );

    return res.json({
      roundId,
      bets: merged.slice(0, 80),
    });
  } catch {
    return res.status(500).json({ message: "Server Error" });
  }
};
