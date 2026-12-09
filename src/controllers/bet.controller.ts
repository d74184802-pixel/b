import { randomUUID } from "node:crypto";
import { setWalletMovement } from "../services/walletMovement.service";
import { Response } from "express";
import { prisma } from "../config/prisma";
import { getBotBetsForRound } from "../services/botBets.service";
import { toPublicRoundBet } from "../services/roundBetsFeed.service";
import type { AuthRequest } from "../middleware/auth.middleware";
import { refreshQueueHeadFromPattern } from "../services/resultQueue.service";
import { isFollowQueueResultEnabled } from "../services/followQueueResult.service";
import {
  emitAdminBetPlaced,
  emitAdminQueueSnapshot,
  emitRoundBetPlaced,
} from "../socket/socket";

let betQueueRefreshTimer: ReturnType<typeof setTimeout> | null = null;

const scheduleQueueRefreshAfterBet = (): void => {
  if (isFollowQueueResultEnabled()) {
    return;
  }
  if (betQueueRefreshTimer) {
    clearTimeout(betQueueRefreshTimer);
  }

  betQueueRefreshTimer = setTimeout(() => {
    betQueueRefreshTimer = null;
    void refreshQueueHeadFromPattern()
      .then(() => {
        emitAdminQueueSnapshot();
      })
      .catch((error) => {
        console.error("Bet-triggered queue refresh failed", error);
      });
  }, 1500);
};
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

    const result = await prisma.$transaction(async (tx) => {
      const movementReference = randomUUID();
      await setWalletMovement(tx, "FAST_PARITY_STAKE", movementReference);
      const user = await debitUserBalance(tx, userId, amount);

      const bet = await tx.bet.create({
        data: {
          id: movementReference,
          userId,
          winningsStake: user.winningsStake,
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

    const publicBet = toPublicRoundBet(
      {
        ...result.bet,
        user: { phone: result.phone ?? "" },
      },
      userId
    );

    emitRoundBetPlaced(publicBet);
    emitAdminBetPlaced();
    scheduleQueueRefreshAfterBet();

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
