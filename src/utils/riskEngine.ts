import { BetType } from "@prisma/client";
import {
  GameColor,
  getColorFromNumber,
  numbersForColor,
  outcomeFromColor,
  outcomeFromNumber,
  RoundOutcome,
} from "./resultEngine";
import { applyWinFee } from "./winFee";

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
  color: GameColor;
  number: number;
  winningPayout: number;
  losingBets: number;
  remainingBalance: number;
  safe: boolean;
};

export type RiskEngineResult = {
  systemBalance: number;
  minimumReserve: number;
  betTotals: BetExposureTotals;
  outcomes: OutcomeRiskResult[];
  safeOutcomes: OutcomeRiskResult[];
  unsafeOutcomes: OutcomeRiskResult[];
  recommendedOutcome: OutcomeRiskResult | null;
  protectionMode: boolean;
};

const COLOR_MULTIPLIERS: Record<GameColor, number> = {
  RED: 2,
  GREEN: 2,
  VIOLET: 1.5,
};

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
  outcome: RoundOutcome
): number => {
  if (bet.type === BetType.COLOR && bet.color) {
    const normalized = bet.color.toUpperCase() as GameColor;

    if (normalized === outcome.color) {
      const gross = bet.amount * (COLOR_MULTIPLIERS[normalized] ?? 0);
      return applyWinFee(gross).netPayout;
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

const bestNumberForColor = (color: GameColor, bets: RiskBetInput[]): number => {
  const candidates = numbersForColor(color);
  let lowestPayout = Number.POSITIVE_INFINITY;
  const tiedNumbers: number[] = [];

  for (const number of candidates) {
    const outcome = outcomeFromColor(color, number);
    let payout = 0;

    for (const bet of bets) {
      payout += calculateBetPayout(bet, outcome);
    }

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

export const calculateColorOutcomeRisk = (
  systemBalance: number,
  minimumReserve: number,
  bets: RiskBetInput[],
  color: GameColor
): OutcomeRiskResult => {
  const number = bestNumberForColor(color, bets);
  const outcome = outcomeFromColor(color, number);

  let winningPayout = 0;
  let losingBets = 0;

  for (const bet of bets) {
    const payout = calculateBetPayout(bet, outcome);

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

export const analyzeAllNumberOutcomes = (
  systemBalance: number,
  minimumReserve: number,
  bets: RiskBetInput[]
): OutcomeRiskResult[] => {
  const outcomes: OutcomeRiskResult[] = [];

  for (let number = 0; number <= 9; number += 1) {
    const roundOutcome = outcomeFromNumber(number);
    const { analysis } = isOutcomeSafe(
      systemBalance,
      minimumReserve,
      bets,
      roundOutcome
    );
    outcomes.push(analysis);
  }

  return outcomes;
};

export const analyzeHouseRisk = (
  systemBalance: number,
  minimumReserve: number,
  bets: RiskBetInput[]
): RiskEngineResult => {
  const betTotals = aggregateBetExposure(bets);
  const outcomes = analyzeAllNumberOutcomes(
    systemBalance,
    minimumReserve,
    bets
  );

  const safeOutcomes = outcomes.filter((outcome) => outcome.safe);
  const unsafeOutcomes = outcomes.filter((outcome) => !outcome.safe);
  const protectionMode = safeOutcomes.length === 0;

  const pickLowestPayout = (items: OutcomeRiskResult[]) =>
    [...items].sort((left, right) => {
      if (left.winningPayout !== right.winningPayout) {
        return left.winningPayout - right.winningPayout;
      }

      return right.remainingBalance - left.remainingBalance;
    })[0];

  const recommendedOutcome = protectionMode
    ? pickLowestPayout(outcomes)
    : pickLowestPayout(safeOutcomes);

  return {
    systemBalance,
    minimumReserve,
    betTotals,
    outcomes,
    safeOutcomes,
    unsafeOutcomes,
    recommendedOutcome,
    protectionMode,
  };
};

export const isOutcomeSafe = (
  systemBalance: number,
  minimumReserve: number,
  bets: RiskBetInput[],
  outcome: RoundOutcome
): { safe: boolean; remainingBalance: number; analysis: OutcomeRiskResult } => {
  let winningPayout = 0;
  let losingBets = 0;

  for (const bet of bets) {
    const payout = calculateBetPayout(bet, outcome);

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

  const analysis: OutcomeRiskResult = {
    color: outcome.color,
    number: outcome.number,
    winningPayout,
    losingBets,
    remainingBalance,
    safe,
  };

  return {
    safe: analysis.safe,
    remainingBalance,
    analysis,
  };
};

/** @deprecated Use single-color getColorFromNumber from resultEngine */
export { getColorFromNumber };
