import { prisma } from "../config/prisma";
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
import {
  ensureSystemWallet as ensureGameSystemWallet,
  getSystemWalletBalance as getGameSystemWalletBalance,
  listSystemWallets,
} from "./systemWallet.service";

export const ensureSystemWallet = () => ensureGameSystemWallet("color");
export const getSystemWalletBalance = () => getGameSystemWalletBalance("color");
export { listSystemWallets };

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
