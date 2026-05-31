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

type GameRoundHistoryRow = {
  id: string;
  roundNumber: number;
  roundId: string | null;
  resultNumber: number | null;
  resultColor: string | null;
  patternFamily: number | null;
  patternPosition: number | null;
  overridden: boolean;
  overrideReason: string | null;
  createdAt: Date;
};

export const getResultHistory = async (req: Request, res: Response) => {
  try {
    const limit = getHistoryLimit(req.query.limit);

    const rounds = (await prisma.gameRound.findMany({
      where: {
        status: "COMPLETED",
      },
      orderBy: {
        createdAt: "desc",
      },
      take: limit,
    })) as unknown as GameRoundHistoryRow[];

    res.json({
      history: rounds.map((round) => ({
        id: round.id,
        roundId:
          round.roundId ??
          generateRoundId(round.roundNumber, round.createdAt),
        roundNumber: round.roundNumber,
        resultNumber: round.resultNumber,
        resultColor: round.resultColor,
        result: round.resultColor,
        color: round.resultColor,
        patternFamily: round.patternFamily,
        patternPosition: round.patternPosition,
        overridden: round.overridden,
        overrideReason: round.overrideReason,
        createdAt: round.createdAt,
      })),
    });
  } catch {
    res.status(500).json({
      message: "Server Error",
    });
  }
};
