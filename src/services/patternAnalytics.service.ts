import { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma";
import { ensureSystemWallet } from "./riskAnalysis.service";
import { PATTERN_FAMILIES } from "./patternEngine.service";
import { GameColor } from "../utils/resultEngine";

const HISTORY_LIMIT = 100;

type GameRoundAnalyticsRow = {
  resultColor: string | null;
  patternFamily: number | null;
  overridden: boolean;
  createdAt: Date;
};

export const getPatternAnalytics = async () => {
  const [rounds, wallet] = await Promise.all([
    prisma.gameRound.findMany({
      where: {
        status: "COMPLETED",
        resultColor: { not: null },
      },
      orderBy: { createdAt: "desc" },
      take: HISTORY_LIMIT,
    }),
    ensureSystemWallet(),
  ]);

  const analyticsRows = rounds as unknown as GameRoundAnalyticsRow[];
  const chronological = [...analyticsRows].reverse();
  const colorCounts: Record<GameColor, number> = {
    GREEN: 0,
    RED: 0,
    VIOLET: 0,
  };
  const familyUsage: Record<number, number> = {};
  let overrideCount = 0;

  for (const round of analyticsRows) {
    const color = round.resultColor?.toUpperCase() as GameColor | undefined;

    if (color && colorCounts[color] !== undefined) {
      colorCounts[color] += 1;
    }

    if (round.patternFamily) {
      familyUsage[round.patternFamily] =
        (familyUsage[round.patternFamily] ?? 0) + 1;
    }

    if (round.overridden) {
      overrideCount += 1;
    }
  }

  const total = analyticsRows.length || 1;

  const patternUsage = Object.entries(PATTERN_FAMILIES).map(([family, pattern]) => {
    const familyNumber = Number(family);
    const used = familyUsage[familyNumber] ?? 0;

    return {
      family: familyNumber,
      pattern,
      count: used,
      percentage: Number(((used / total) * 100).toFixed(2)),
    };
  });

  const balanceTrend = chronological.map((round, index) => ({
    roundIndex: index + 1,
    createdAt: round.createdAt,
    overridden: round.overridden,
  }));

  return {
    last100Rounds: analyticsRows.length,
    colorDistribution: {
      greenPercent: Number(((colorCounts.GREEN / total) * 100).toFixed(2)),
      redPercent: Number(((colorCounts.RED / total) * 100).toFixed(2)),
      violetPercent: Number(((colorCounts.VIOLET / total) * 100).toFixed(2)),
      counts: colorCounts,
    },
    patternUsage,
    overrideCount,
    overrideRate: Number(((overrideCount / total) * 100).toFixed(2)),
    systemBalance: wallet.balance,
    systemBalanceTrend: balanceTrend,
  };
};
