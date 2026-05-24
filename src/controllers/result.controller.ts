import { Request, Response } from "express";
import { prisma } from "../config/prisma";
import { generateRoundId } from "../services/activeRound.service";

const getHistoryLimit = (value: unknown) => {
  const parsed = Number(value ?? 20);

  if (!Number.isInteger(parsed) || parsed < 1) {
    return 20;
  }

  return Math.min(parsed, 100);
};

export const getResultHistory = async (req: Request, res: Response) => {
  try {
    const limit = getHistoryLimit(req.query.limit);

    const rounds = await prisma.gameRound.findMany({
      where: {
        status: "COMPLETED",
      },
      orderBy: {
        createdAt: "desc",
      },
      take: limit,
    });

    res.json({
      history: rounds.map((round) => ({
        id: round.id,
        roundId:
          round.roundId ??
          generateRoundId(round.roundNumber, round.createdAt),
        roundNumber: round.roundNumber,
        resultNumber: round.resultNumber,
        resultColor: round.resultColor,
        colors: round.resultColor ? round.resultColor.split(",") : [],
        createdAt: round.createdAt,
      })),
    });
  } catch (error) {
    res.status(500).json({
      message: "Server Error",
    });
  }
};
