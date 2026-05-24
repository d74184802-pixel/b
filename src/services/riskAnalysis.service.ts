import { prisma } from "../config/prisma";
import { getActiveRoundId } from "./activeRound.service";
import type { Outcome } from "./resultQueue.service";
import {
  analyzeHouseRisk,
  isOutcomeSafe,
  type RiskBetInput,
  type RiskEngineResult,
} from "../utils/riskEngine";
import { outcomeFromNumber } from "../utils/resultEngine";

const DEFAULT_SYSTEM_BALANCE = 5000;
const SYSTEM_WALLET_ID = "house-wallet";

export const ensureSystemWallet = async () => {
  const existing = await prisma.systemWallet.findFirst({
    orderBy: { updatedAt: "desc" },
  });

  if (existing) {
    return existing;
  }

  return prisma.systemWallet.create({
    data: {
      id: SYSTEM_WALLET_ID,
      balance: DEFAULT_SYSTEM_BALANCE,
    },
  });
};

export const getSystemWalletBalance = async (): Promise<number> => {
  const wallet = await ensureSystemWallet();
  return wallet.balance;
};

export const fetchCurrentRoundBets = async (
  roundId: string = getActiveRoundId()
): Promise<RiskBetInput[]> => {
  if (!roundId) {
    return [];
  }

  const bets = await prisma.bet.findMany({
    where: {
      roundId,
      status: "PENDING",
    },
    select: {
      type: true,
      color: true,
      number: true,
      amount: true,
    },
  });

  return bets;
};

export const buildRiskAnalysis = async (
  roundId: string = getActiveRoundId()
): Promise<RiskEngineResult & { roundId: string }> => {
  const wallet = await ensureSystemWallet();
  const bets = await fetchCurrentRoundBets(roundId);
  const analysis = analyzeHouseRisk(wallet.balance, bets);

  return {
    ...analysis,
    roundId,
  };
};

export const recommendedOutcomeToQueue = (
  analysis: RiskEngineResult
): Outcome | null => {
  if (!analysis.recommendedOutcome) {
    return null;
  }

  return {
    number: analysis.recommendedOutcome.number,
    colors: analysis.recommendedOutcome.colors,
  };
};

export const applySystemWalletSettlement = async (
  outcome: Outcome,
  roundId: string = getActiveRoundId()
): Promise<number> => {
  const bets = await fetchCurrentRoundBets(roundId);

  return prisma.$transaction(async (tx) => {
    const wallet =
      (await tx.systemWallet.findFirst({ orderBy: { updatedAt: "desc" } })) ??
      (await tx.systemWallet.create({
        data: {
          id: SYSTEM_WALLET_ID,
          balance: DEFAULT_SYSTEM_BALANCE,
        },
      }));

    const { analysis, safe } = isOutcomeSafe(
      wallet.balance,
      bets,
      outcome.number,
      outcome.colors
    );

    if (!safe) {
      throw new Error(
        "Cannot settle system wallet: outcome would breach house balance"
      );
    }

    await tx.systemWallet.update({
      where: { id: wallet.id },
      data: { balance: analysis.remainingBalance },
    });

    return analysis.remainingBalance;
  });
};

export const formatRiskAnalysisResponse = (
  analysis: RiskEngineResult & { roundId: string }
) => ({
  roundId: analysis.roundId,
  systemBalance: analysis.systemBalance,
  totalCollectedBets: analysis.betTotals.totalCollected,
  betTotals: {
    RED: analysis.betTotals.RED,
    GREEN: analysis.betTotals.GREEN,
    VIOLET: analysis.betTotals.VIOLET,
    numbers: analysis.betTotals.numbers,
  },
  safeOutcomes: analysis.safeOutcomes,
  unsafeOutcomes: analysis.unsafeOutcomes,
  recommendedOutcome: analysis.recommendedOutcome,
  protectionMode: analysis.protectionMode,
  outcomes: analysis.outcomes,
});

export const evaluateAdminOutcomeOverride = async (
  number: number,
  colors?: string[]
) => {
  const wallet = await ensureSystemWallet();
  const bets = await fetchCurrentRoundBets();
  const normalized = outcomeFromNumber(number, colors);
  const { safe, analysis } = isOutcomeSafe(
    wallet.balance,
    bets,
    normalized.number,
    normalized.colors
  );

  return {
    outcome: normalized,
    analysis,
    safe,
    protectionMode: !safe,
    warning: safe
      ? null
      : "Unsafe outcome: system balance would reach zero or go negative",
  };
};
