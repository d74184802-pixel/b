import { Request, Response } from "express";
import { prisma } from "../config/prisma";
import {
  getActiveRoundId,
  getActiveRoundNumber,
  getCurrentTimer,
} from "../services/activeRound.service";
import { aggregateBetPlacements } from "../utils/betAnalytics";

export const getCurrentRoundBetAnalytics = async (
  _req: Request,
  res: Response
) => {
  try {
    const roundId = getActiveRoundId();
    const roundNumber = getActiveRoundNumber();

    const bets = await prisma.bet.findMany({
      where: { roundId },
      select: {
        color: true,
        number: true,
        amount: true,
        status: true,
        type: true,
      },
    });

    const pendingBets = bets.filter((bet) => bet.status === "PENDING");
    const placements = aggregateBetPlacements(bets);
    const pendingPlacements = aggregateBetPlacements(pendingBets);

    return res.json({
      roundId,
      roundNumber,
      timer: getCurrentTimer(),
      placements,
      pendingPlacements,
    });
  } catch {
    return res.status(500).json({ message: "Server Error" });
  }
};

export const getSystemBalance = async (_req: Request, res: Response) => {
  try {
    const roundId = getActiveRoundId();

    const [balanceAggregate, userCountByRole, currentRoundBets] =
      await Promise.all([
        prisma.user.aggregate({
          _sum: { balance: true },
          _count: { id: true },
        }),
        prisma.user.groupBy({
          by: ["role"],
          _sum: { balance: true },
          _count: { id: true },
        }),
        prisma.bet.aggregate({
          where: { roundId },
          _sum: { amount: true },
          _count: { id: true },
        }),
      ]);

    const balancesByRole = userCountByRole.map((row) => ({
      role: row.role,
      userCount: row._count.id,
      totalBalance: row._sum.balance ?? 0,
    }));

    return res.json({
      systemBalance: balanceAggregate._sum.balance ?? 0,
      totalUsers: balanceAggregate._count.id,
      balancesByRole,
      currentRound: {
        roundId,
        roundNumber: getActiveRoundNumber(),
        timer: getCurrentTimer(),
        totalBetAmount: currentRoundBets._sum.amount ?? 0,
        totalBets: currentRoundBets._count.id,
      },
    });
  } catch {
    return res.status(500).json({ message: "Server Error" });
  }
};
