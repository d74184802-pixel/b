import { prisma } from "../config/prisma";
import { buildCanonicalRoundId } from "../utils/roundId";

export type RoundHistoryRow = {
  id: string;
  roundNumber: number;
  roundId: string;
  resultNumber: number | null;
  resultColor: string | null;
  patternFamily: number | null;
  patternPosition: number | null;
  overridden: boolean;
  overrideReason: string | null;
  createdAt: Date;
};

export const fetchDistinctCompletedRounds = async (
  limit: number,
  offset: number
): Promise<RoundHistoryRow[]> => {
  const rows = await prisma.$queryRaw<RoundHistoryRow[]>`
    SELECT
      g."id",
      g."roundNumber",
      g."roundId",
      g."resultNumber",
      g."resultColor",
      g."patternFamily",
      g."patternPosition",
      g."overridden",
      g."overrideReason",
      g."createdAt"
    FROM "GameRound" g
    INNER JOIN (
      SELECT "roundNumber", MAX("createdAt") AS "maxCreatedAt"
      FROM "GameRound"
      WHERE "status" = 'COMPLETED'
      GROUP BY "roundNumber"
    ) latest
      ON g."roundNumber" = latest."roundNumber"
      AND g."createdAt" = latest."maxCreatedAt"
    WHERE g."status" = 'COMPLETED'
    ORDER BY g."createdAt" DESC
    LIMIT ${limit}
    OFFSET ${offset}
  `;

  return rows.map((row) => ({
    ...row,
    roundId: buildCanonicalRoundId(row.roundNumber, row.createdAt),
  }));
};

export const countDistinctCompletedRounds = async (): Promise<number> => {
  const result = await prisma.$queryRaw<{ count: bigint }[]>`
    SELECT COUNT(*)::bigint AS count
    FROM (
      SELECT "roundNumber"
      FROM "GameRound"
      WHERE "status" = 'COMPLETED'
      GROUP BY "roundNumber"
    ) AS distinct_rounds
  `;

  return Number(result[0]?.count ?? 0);
};

export const getNextRoundNumber = async (): Promise<number> => {
  const latest = await prisma.gameRound.findFirst({
    orderBy: { roundNumber: "desc" },
    select: { roundNumber: true },
  });

  return (latest?.roundNumber ?? 0) + 1;
};

export const isRoundNumberCompleted = async (
  roundNumber: number
): Promise<boolean> => {
  const existing = await prisma.gameRound.findFirst({
    where: { roundNumber },
    select: { status: true },
  });

  return existing?.status === "COMPLETED";
};
