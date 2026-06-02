import { prisma } from "../config/prisma";
import { applyWinFee } from "../utils/winFee";
import { calculatePlatformFee } from "./referralCommission.service";
import { getActiveRoundId } from "./activeRound.service";
import type { Outcome } from "./resultQueue.service";
import {
  analyzeHouseRisk,
  isOutcomeSafe,
  type RiskBetInput,
  type RiskEngineResult,
} from "../utils/riskEngine";
import {
  colorsForOutcomeDisplay,
  outcomeFromColor,
  RoundOutcome,
  withOutcomeColors,
} from "../utils/resultEngine";
import {
  APP_SETTING_KEYS,
  DEFAULT_MINIMUM_SYSTEM_RESERVE,
  getAppSettingNumber,
} from "./appSetting.service";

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

export const getMinimumSystemReserve = async (): Promise<number> => {
  return getAppSettingNumber(
    APP_SETTING_KEYS.minimumSystemReserve,
    DEFAULT_MINIMUM_SYSTEM_RESERVE
  );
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
  const minimumReserve = await getMinimumSystemReserve();
  const bets = await fetchCurrentRoundBets(roundId);
  const analysis = analyzeHouseRisk(wallet.balance, minimumReserve, bets);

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

  const recommended = analysis.recommendedOutcome;

  return {
    ...outcomeFromColor(recommended.color, recommended.number),
    patternFamily: 0,
    patternPosition: 0,
    patternColor: recommended.color,
    overridden: true,
    overrideReason: analysis.protectionMode
      ? "SYSTEM_BALANCE_FORCE"
      : "RISK_FALLBACK",
  };
};

export const applySystemWalletSettlement = async (
  outcome: Outcome,
  roundId: string = getActiveRoundId()
): Promise<number> => {
  const bets = await fetchCurrentRoundBets(roundId);
  const minimumReserve = await getMinimumSystemReserve();

  return prisma.$transaction(async (tx) => {
    const wallet =
      (await tx.systemWallet.findFirst({ orderBy: { updatedAt: "desc" } })) ??
      (await tx.systemWallet.create({
        data: {
          id: SYSTEM_WALLET_ID,
          balance: DEFAULT_SYSTEM_BALANCE,
        },
      }));

    if (bets.length === 0) {
      return wallet.balance;
    }

    let houseDelta = 0;

    for (const bet of bets) {
      const grossWin =
        bet.type === "COLOR" && bet.color?.toUpperCase() === outcome.color
          ? bet.amount *
            (outcome.color === "VIOLET" ? 1.5 : outcome.color === "RED" ? 2 : 2)
          : bet.type === "NUMBER" && bet.number === outcome.number
            ? bet.amount * (outcome.color === "VIOLET" ? 4.5 : 9)
            : 0;

      const platformFee = calculatePlatformFee(bet.amount);
      const netPayout = grossWin > 0 ? applyWinFee(grossWin).netPayout : 0;

      // Stake in, winner paid out, 10% platform fee reserved (referral split runs in settleBets).
      houseDelta += bet.amount - netPayout - platformFee;
    }

    const remainingBalance = wallet.balance + houseDelta;

    const totalNetPayout = bets.reduce((sum, bet) => {
      const grossWin =
        bet.type === "COLOR" && bet.color?.toUpperCase() === outcome.color
          ? bet.amount *
            (outcome.color === "VIOLET" ? 1.5 : outcome.color === "RED" ? 2 : 2)
          : bet.type === "NUMBER" && bet.number === outcome.number
            ? bet.amount * (outcome.color === "VIOLET" ? 4.5 : 9)
            : 0;

      return sum + (grossWin > 0 ? applyWinFee(grossWin).netPayout : 0);
    }, 0);

    if (remainingBalance < 0) {
      console.warn(
        `[color] System wallet would go negative (${remainingBalance}); settling anyway.`
      );
    } else if (totalNetPayout > 0 && remainingBalance < minimumReserve) {
      console.warn(
        `[color] System wallet below minimum reserve (${remainingBalance}); settling anyway.`
      );
    }

    await tx.systemWallet.update({
      where: { id: wallet.id },
      data: { balance: remainingBalance },
    });

    return remainingBalance;
  });
};

export const formatOutcomeRisk = (outcome: RiskEngineResult["outcomes"][number]) => ({
  ...outcome,
  colors: colorsForOutcomeDisplay(outcome),
});

export const formatRiskAnalysisResponse = (
  analysis: RiskEngineResult & { roundId: string }
) => ({
  roundId: analysis.roundId,
  systemBalance: analysis.systemBalance,
  minimumReserve: analysis.minimumReserve,
  totalCollectedBets: analysis.betTotals.totalCollected,
  betTotals: {
    RED: analysis.betTotals.RED,
    GREEN: analysis.betTotals.GREEN,
    VIOLET: analysis.betTotals.VIOLET,
    numbers: analysis.betTotals.numbers ?? Array(10).fill(0),
  },
  safeOutcomes: analysis.safeOutcomes.map(formatOutcomeRisk),
  unsafeOutcomes: analysis.unsafeOutcomes.map(formatOutcomeRisk),
  recommendedOutcome: analysis.recommendedOutcome
    ? formatOutcomeRisk(analysis.recommendedOutcome)
    : null,
  protectionMode: analysis.protectionMode,
  outcomes: analysis.outcomes.map(formatOutcomeRisk),
});

export { withOutcomeColors };

export const evaluateAdminOutcomeOverride = async (outcome: RoundOutcome) => {
  const wallet = await ensureSystemWallet();
  const minimumReserve = await getMinimumSystemReserve();
  const bets = await fetchCurrentRoundBets();
  const normalized = outcomeFromColor(outcome.color, outcome.number);
  const { safe, analysis } = isOutcomeSafe(
    wallet.balance,
    minimumReserve,
    bets,
    normalized
  );

  return {
    outcome: normalized,
    analysis,
    safe,
    protectionMode: !safe,
    warning: safe
      ? null
      : "Unsafe outcome: system balance would fall below minimum reserve",
  };
};
