import { BetType } from "@prisma/client";
import { getColorFromNumber } from "./resultEngine";

export type RiskBetInput = {
  type: BetType;
  color: string | null;
  number: number | null;
  amount: number;
};

export type BetExposureTotals = {
  RED: number;
  GREEN: number;
  VIOLET: number;
  numbers: number[];
  totalCollected: number;
};

export type OutcomeRiskResult = {
  number: number;
  colors: string[];
  winningPayout: number;
  losingBets: number;
  remainingBalance: number;
  safe: boolean;
};

export type RiskEngineResult = {
  systemBalance: number;
  betTotals: BetExposureTotals;
  outcomes: OutcomeRiskResult[];
  safeOutcomes: OutcomeRiskResult[];
  unsafeOutcomes: OutcomeRiskResult[];
  recommendedOutcome: OutcomeRiskResult | null;
  protectionMode: boolean;
};

const COLOR_MULTIPLIERS: Record<string, number> = {
  RED: 2,
  GREEN: 2,
  VIOLET: 1.5,
};

const SAFEST_WEIGHT = 0.7;

export const aggregateBetExposure = (bets: RiskBetInput[]): BetExposureTotals => {
  const totals: BetExposureTotals = {
    RED: 0,
    GREEN: 0,
    VIOLET: 0,
    numbers: Array(10).fill(0),
    totalCollected: 0,
  };

  for (const bet of bets) {
    totals.totalCollected += bet.amount;

    if (bet.type === BetType.COLOR && bet.color) {
      const color = bet.color.toUpperCase();
      if (color === "RED") {
        totals.RED += bet.amount;
      } else if (color === "GREEN") {
        totals.GREEN += bet.amount;
      } else if (color === "VIOLET") {
        totals.VIOLET += bet.amount;
      }
    }

    if (
      bet.type === BetType.NUMBER &&
      bet.number !== null &&
      bet.number !== undefined &&
      bet.number >= 0 &&
      bet.number <= 9
    ) {
      totals.numbers[bet.number] += bet.amount;
    }
  }

  return totals;
};

export const calculateBetPayout = (
  bet: RiskBetInput,
  outcomeNumber: number,
  outcomeColors: string[]
): number => {
  if (bet.type === BetType.COLOR && bet.color) {
    const normalized = bet.color.toUpperCase();
    if (outcomeColors.includes(normalized)) {
      return bet.amount * (COLOR_MULTIPLIERS[normalized] ?? 0);
    }
    return 0;
  }

  if (bet.type === BetType.NUMBER && bet.number === outcomeNumber) {
    if (outcomeNumber === 0 || outcomeNumber === 5) {
      return bet.amount * 4.5;
    }

    return bet.amount * 9;
  }

  return 0;
};

export const calculateOutcomeRisk = (
  systemBalance: number,
  bets: RiskBetInput[],
  outcomeNumber: number
): OutcomeRiskResult => {
  const colors = getColorFromNumber(outcomeNumber);

  let winningPayout = 0;
  let losingBets = 0;

  for (const bet of bets) {
    const payout = calculateBetPayout(bet, outcomeNumber, colors);

    if (payout > 0) {
      winningPayout += payout;
    } else {
      losingBets += bet.amount;
    }
  }

  const remainingBalance = systemBalance + losingBets - winningPayout;

  return {
    number: outcomeNumber,
    colors,
    winningPayout,
    losingBets,
    remainingBalance,
    safe: remainingBalance > 0,
  };
};

export const analyzeHouseRisk = (
  systemBalance: number,
  bets: RiskBetInput[]
): RiskEngineResult => {
  const betTotals = aggregateBetExposure(bets);

  const outcomes: OutcomeRiskResult[] = [];

  for (let number = 0; number <= 9; number += 1) {
    outcomes.push(calculateOutcomeRisk(systemBalance, bets, number));
  }

  const safeOutcomes = outcomes.filter((outcome) => outcome.safe);
  const unsafeOutcomes = outcomes.filter((outcome) => !outcome.safe);
  const protectionMode = safeOutcomes.length === 0;

  const recommendedOutcome = protectionMode
    ? null
    : selectWeightedSafeOutcome(safeOutcomes);

  return {
    systemBalance,
    betTotals,
    outcomes,
    safeOutcomes,
    unsafeOutcomes,
    recommendedOutcome,
    protectionMode,
  };
};

export const selectWeightedSafeOutcome = (
  safeOutcomes: OutcomeRiskResult[]
): OutcomeRiskResult | null => {
  if (safeOutcomes.length === 0) {
    return null;
  }

  const sorted = [...safeOutcomes].sort(
    (left, right) => right.remainingBalance - left.remainingBalance
  );

  const safest = sorted[0];

  if (safeOutcomes.length === 1 || Math.random() < SAFEST_WEIGHT) {
    return safest;
  }

  const alternatives = safeOutcomes.filter(
    (outcome) => outcome.number !== safest.number
  );

  if (alternatives.length === 0) {
    return safest;
  }

  const randomIndex = Math.floor(Math.random() * alternatives.length);
  return alternatives[randomIndex];
};

export const isOutcomeSafe = (
  systemBalance: number,
  bets: RiskBetInput[],
  outcomeNumber: number,
  colors?: string[]
): { safe: boolean; remainingBalance: number; analysis: OutcomeRiskResult } => {
  const outcomeColors = colors?.length
    ? colors.map((color) => color.toUpperCase())
    : getColorFromNumber(outcomeNumber);

  let winningPayout = 0;
  let losingBets = 0;

  for (const bet of bets) {
    const payout = calculateBetPayout(bet, outcomeNumber, outcomeColors);

    if (payout > 0) {
      winningPayout += payout;
    } else {
      losingBets += bet.amount;
    }
  }

  const remainingBalance = systemBalance + losingBets - winningPayout;

  const analysis: OutcomeRiskResult = {
    number: outcomeNumber,
    colors: outcomeColors,
    winningPayout,
    losingBets,
    remainingBalance,
    safe: remainingBalance > 0,
  };

  return { safe: analysis.safe, remainingBalance, analysis };
};
