import { Request, Response } from "express";
import { prisma } from "../config/prisma";
import { generateRoundId } from "../services/activeRound.service";

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 20;
const MAX_HISTORY_TOTAL = 100;

const getPageLimit = (value: unknown) => {
  const parsed = Number(value ?? DEFAULT_PAGE_SIZE);

  if (!Number.isInteger(parsed) || parsed < 1) {
    return DEFAULT_PAGE_SIZE;
  }

  return Math.min(parsed, MAX_PAGE_SIZE);
};

const getPageOffset = (value: unknown) => {
  const parsed = Number(value ?? 0);

  if (!Number.isInteger(parsed) || parsed < 0) {
    return 0;
  }

  return Math.min(parsed, MAX_HISTORY_TOTAL);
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
    const limit = getPageLimit(req.query.limit);
    const offset = getPageOffset(req.query.offset);
    const remaining = Math.max(0, MAX_HISTORY_TOTAL - offset);
    const take = Math.min(limit, remaining);

    const [rounds, completedCount] = await Promise.all([
      take === 0
        ? Promise.resolve([])
        : prisma.gameRound.findMany({
            where: {
              status: "COMPLETED",
            },
            orderBy: {
              createdAt: "desc",
            },
            skip: offset,
            take,
          }),
      prisma.gameRound.count({
        where: {
          status: "COMPLETED",
        },
      }),
    ]);

    const typedRounds = rounds as unknown as GameRoundHistoryRow[];
    const total = Math.min(completedCount, MAX_HISTORY_TOTAL);
    const hasMore = offset + typedRounds.length < total;

    res.json({
      history: typedRounds.map((round) => ({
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
      pagination: {
        limit,
        offset,
        count: typedRounds.length,
        total,
        hasMore,
        maxTotal: MAX_HISTORY_TOTAL,
      },
    });
  } catch {
    res.status(500).json({
      message: "Server Error",
    });
  }
};
