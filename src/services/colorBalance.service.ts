import { BetType } from "@prisma/client";
import {
  GameColor,
  numbersForColor,
  outcomeFromColor,
  RoundOutcome,
} from "../utils/resultEngine";
import { RiskBetInput } from "../utils/riskEngine";
import { applyWinFee } from "../utils/winFee";

const COLOR_MULTIPLIERS: Record<GameColor, number> = {
  RED: 2,
  GREEN: 2,
  VIOLET: 1.5,
};

export type ColorPayoutAnalysis = {
  color: GameColor;
  number: number;
  winningPayout: number;
  losingBets: number;
  remainingBalance: number;
  safe: boolean;
};

export const calculateBetPayoutForOutcome = (
  bet: RiskBetInput,
  outcome: RoundOutcome
): number => {
  if (bet.type === BetType.COLOR && bet.color) {
    const normalized = bet.color.toUpperCase() as GameColor;

    if (normalized === outcome.color) {
      return applyWinFee(bet.amount * COLOR_MULTIPLIERS[normalized]).netPayout;
    }

    return 0;
  }

  if (bet.type === BetType.NUMBER && bet.number === outcome.number) {
    const gross =
      outcome.color === "VIOLET" ? bet.amount * 4.5 : bet.amount * 9;
    return applyWinFee(gross).netPayout;
  }

  return 0;
};

export const calculateTotalPayout = (
  bets: RiskBetInput[],
  outcome: RoundOutcome
): number => {
  let winningPayout = 0;

  for (const bet of bets) {
    winningPayout += calculateBetPayoutForOutcome(bet, outcome);
  }

  return winningPayout;
};

export const bestNumberForColor = (
  color: GameColor,
  bets: RiskBetInput[]
): number => {
  const candidates = numbersForColor(color);
  let lowestPayout = Number.POSITIVE_INFINITY;
  const tiedNumbers: number[] = [];

  for (const number of candidates) {
    const payout = calculateTotalPayout(bets, outcomeFromColor(color, number));

    if (payout < lowestPayout) {
      lowestPayout = payout;
      tiedNumbers.length = 0;
      tiedNumbers.push(number);
    } else if (payout === lowestPayout) {
      tiedNumbers.push(number);
    }
  }

  return tiedNumbers[Math.floor(Math.random() * tiedNumbers.length)]!;
};

export const analyzeColorOutcome = (
  systemBalance: number,
  minimumReserve: number,
  bets: RiskBetInput[],
  color: GameColor
): ColorPayoutAnalysis => {
  const number = bestNumberForColor(color, bets);
  const outcome = outcomeFromColor(color, number);

  let winningPayout = 0;
  let losingBets = 0;

  for (const bet of bets) {
    const payout = calculateBetPayoutForOutcome(bet, outcome);

    if (payout > 0) {
      winningPayout += payout;
    } else {
      losingBets += bet.amount;
    }
  }

  const remainingBalance = systemBalance + losingBets - winningPayout;

  const safe =
    winningPayout === 0
      ? systemBalance >= 0
      : remainingBalance >= minimumReserve;

  return {
    color,
    number,
    winningPayout,
    losingBets,
    remainingBalance,
    safe,
  };
};

export const pickFallbackOutcome = (
  analyses: ColorPayoutAnalysis[]
): ColorPayoutAnalysis => {
  const safe = analyses.filter((analysis) => analysis.safe);

  if (safe.length > 0) {
    return [...safe].sort((left, right) => {
      if (left.winningPayout !== right.winningPayout) {
        return left.winningPayout - right.winningPayout;
      }

      return right.remainingBalance - left.remainingBalance;
    })[0];
  }

  return [...analyses].sort(
    (left, right) => right.remainingBalance - left.remainingBalance
  )[0];
};

export const evaluateAllColorOutcomes = (
  systemBalance: number,
  minimumReserve: number,
  bets: RiskBetInput[]
): ColorPayoutAnalysis[] => {
  return (["GREEN", "RED", "VIOLET"] as GameColor[]).map((color) =>
    analyzeColorOutcome(systemBalance, minimumReserve, bets, color)
  );
};

export const selectLowestPayoutSafeOutcome = (
  analyses: ColorPayoutAnalysis[]
): ColorPayoutAnalysis | null => {
  const safe = analyses.filter((analysis) => analysis.safe);

  if (safe.length === 0) {
    return null;
  }

  return [...safe].sort((left, right) => {
    if (left.winningPayout !== right.winningPayout) {
      return left.winningPayout - right.winningPayout;
    }

    return right.remainingBalance - left.remainingBalance;
  })[0];
};

export const scoreCandidateColor = (
  candidate: GameColor,
  patternColor: GameColor,
  trendColor: GameColor,
  randomPick: GameColor
): number => {
  let score = 0;

  if (candidate === patternColor) {
    score += 0.7;
  }

  if (candidate === trendColor) {
    score += 0.2;
  }

  if (candidate === randomPick) {
    score += 0.1;
  }

  return score;
};

export const pickSmartOverrideColor = (
  safeAnalyses: ColorPayoutAnalysis[],
  patternColor: GameColor,
  trendColor: GameColor
): ColorPayoutAnalysis => {
  const lowestPayout = Math.min(...safeAnalyses.map((entry) => entry.winningPayout));
  const lowestGroup = safeAnalyses.filter(
    (entry) => entry.winningPayout === lowestPayout
  );

  if (lowestGroup.length === 1) {
    return lowestGroup[0];
  }

  const randomPick =
    (["GREEN", "RED", "VIOLET"] as GameColor[])[
      Math.floor(Math.random() * 3)
    ];

  return [...lowestGroup].sort((left, right) => {
    const rightScore = scoreCandidateColor(
      right.color,
      patternColor,
      trendColor,
      randomPick
    );
    const leftScore = scoreCandidateColor(
      left.color,
      patternColor,
      trendColor,
      randomPick
    );

    if (leftScore !== rightScore) {
      return rightScore - leftScore;
    }

    return right.remainingBalance - left.remainingBalance;
  })[0];
};
