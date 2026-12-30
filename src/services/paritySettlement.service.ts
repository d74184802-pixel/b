import { randomInt } from "node:crypto";
import type { Bet, Prisma } from "@prisma/client";
import { calculateWinAmount } from "./betSettlement.service";
import {
  calculatePlatformFee,
  getReferralUplines,
  splitReferralFee,
} from "./referralCommission.service";
import {
  type GameColor,
  outcomeFromNumber,
  type RoundOutcome,
} from "../utils/resultEngine";
import { applyWinFee, roundMoney } from "../utils/winFee";

export type ParitySettlementBet = Pick<
  Bet,
  "type" | "color" | "number" | "amount"
>;

export type ParityOutcomeEvaluation = {
  number: number;
  color: GameColor;
  winningPayout: number;
  winningBetAmount: number;
  losingBetAmount: number;
  roundDelta: number;
  projectedBalance: number;
  affordable: boolean;
};

export type ParityOutcomeSelection = {
  outcome: RoundOutcome;
  overridden: boolean;
  overrideReason: "INSUFFICIENT_WALLET_FUNDS" | null;
  locked: ParityOutcomeEvaluation;
  selected: ParityOutcomeEvaluation;
  candidates: ParityOutcomeEvaluation[];
};

export type ParityReferralTotals = {
  totalStake: number;
  totalPlatformFee: number;
  totalSystemShare: number;
};

export async function calculateParityReferralTotals(
  tx: Prisma.TransactionClient,
  bets: ReadonlyArray<Pick<Bet, "userId" | "amount">>
): Promise<ParityReferralTotals> {
  let totalStake = 0;
  let totalPlatformFee = 0;
  let totalSystemShare = 0;
  const uplineCounts = new Map<string, number>();

  for (const bet of bets) {
    totalStake = roundMoney(totalStake + bet.amount);
    if (bet.amount <= 0) {
      continue;
    }

    const fee = calculatePlatformFee(bet.amount);
    if (fee <= 0) {
      continue;
    }

    totalPlatformFee = roundMoney(totalPlatformFee + fee);
    let uplineCount = uplineCounts.get(bet.userId);
    if (uplineCount === undefined) {
      const uplines = await getReferralUplines(bet.userId, tx);
      uplineCount = uplines.length;
      uplineCounts.set(bet.userId, uplineCount);
    }

    const { systemShare } = splitReferralFee(fee, uplineCount);
    totalSystemShare = roundMoney(totalSystemShare + systemShare);
  }

  return {
    totalStake,
    totalPlatformFee,
    totalSystemShare,
  };
}

export function evaluateParityOutcome(params: {
  number: number;
  bets: ReadonlyArray<ParitySettlementBet>;
  walletBalance: number;
  totalSystemShare: number;
}): ParityOutcomeEvaluation {
  const { number, bets, walletBalance, totalSystemShare } = params;
  const outcome = outcomeFromNumber(number);

  let winningPayout = 0;
  let winningBetAmount = 0;
  let losingBetAmount = 0;
  let rawDelta = 0;

  for (const bet of bets) {
    const { netPayout } = applyWinFee(calculateWinAmount(bet, outcome));
    if (netPayout > 0) {
      winningPayout += netPayout;
      winningBetAmount += bet.amount;
    } else {
      losingBetAmount += bet.amount;
    }
    rawDelta += bet.amount - netPayout - calculatePlatformFee(bet.amount);
  }

  const roundedPayout = roundMoney(winningPayout);
  const roundedWinStake = roundMoney(winningBetAmount);
  const roundedLoseStake = roundMoney(losingBetAmount);
  const roundDelta = roundMoney(rawDelta);
  const availableBeforeDelta = roundMoney(walletBalance + totalSystemShare);
  const projectedBalance = roundMoney(availableBeforeDelta + roundDelta);
  const affordable =
    roundDelta >= 0 || availableBeforeDelta >= roundMoney(-roundDelta);

  return {
    number: outcome.number,
    color: outcome.color,
    winningPayout: roundedPayout,
    winningBetAmount: roundedWinStake,
    losingBetAmount: roundedLoseStake,
    roundDelta,
    projectedBalance,
    affordable,
  };
}

export function evaluateAllParityOutcomes(params: {
  bets: ReadonlyArray<ParitySettlementBet>;
  walletBalance: number;
  totalSystemShare: number;
}): ParityOutcomeEvaluation[] {
  return Array.from({ length: 10 }, (_, number) =>
    evaluateParityOutcome({
      number,
      bets: params.bets,
      walletBalance: params.walletBalance,
      totalSystemShare: params.totalSystemShare,
    })
  );
}

const compareAffordable = (
  left: ParityOutcomeEvaluation,
  right: ParityOutcomeEvaluation
): number => {
  if (left.winningPayout !== right.winningPayout) {
    return left.winningPayout - right.winningPayout;
  }
  if (left.projectedBalance !== right.projectedBalance) {
    return right.projectedBalance - left.projectedBalance;
  }
  if (left.winningBetAmount !== right.winningBetAmount) {
    return left.winningBetAmount - right.winningBetAmount;
  }
  return 0;
};

const compareFallback = (
  left: ParityOutcomeEvaluation,
  right: ParityOutcomeEvaluation
): number => {
  if (left.projectedBalance !== right.projectedBalance) {
    return right.projectedBalance - left.projectedBalance;
  }
  if (left.winningPayout !== right.winningPayout) {
    return left.winningPayout - right.winningPayout;
  }
  if (left.winningBetAmount !== right.winningBetAmount) {
    return left.winningBetAmount - right.winningBetAmount;
  }
  return 0;
};

function pickBestCandidate(
  pool: ParityOutcomeEvaluation[],
  compare: (
    left: ParityOutcomeEvaluation,
    right: ParityOutcomeEvaluation
  ) => number,
  pickIndex: (length: number) => number,
  preferredNumber?: number
): ParityOutcomeEvaluation {
  const sorted = [...pool].sort(compare);
  const best = sorted[0]!;
  const tied = sorted.filter((candidate) => compare(candidate, best) === 0);
  if (preferredNumber !== undefined) {
    const preferred = tied.find(
      (candidate) => candidate.number === preferredNumber
    );
    if (preferred) {
      return preferred;
    }
  }
  if (tied.length === 1) {
    return tied[0]!;
  }
  return tied[pickIndex(tied.length)]!;
}

/**
 * Keeps the locked Parity result when the house wallet can cover it.
 * When funds are insufficient, selects a replacement based on winning exposure,
 * betting amounts, and resulting wallet balance.
 */
export function selectParitySettlementOutcome(params: {
  lockedNumber: number;
  bets: ReadonlyArray<ParitySettlementBet>;
  walletBalance: number;
  totalSystemShare: number;
  pickIndex?: (length: number) => number;
}): ParityOutcomeSelection {
  const pickIndex = params.pickIndex ?? ((length: number) => randomInt(length));
  const candidates = evaluateAllParityOutcomes(params);
  const locked = candidates.find((item) => item.number === params.lockedNumber);

  if (!locked) {
    throw new Error(`Invalid locked Parity result: ${params.lockedNumber}`);
  }

  if (locked.affordable) {
    return {
      outcome: outcomeFromNumber(locked.number),
      overridden: false,
      overrideReason: null,
      locked,
      selected: locked,
      candidates,
    };
  }

  const affordableCandidates = candidates.filter(
    (candidate) => candidate.affordable
  );

  const selected =
    affordableCandidates.length > 0
      ? pickBestCandidate(affordableCandidates, compareAffordable, pickIndex)
      : pickBestCandidate(
          candidates,
          compareFallback,
          pickIndex,
          locked.number
        );

  return {
    outcome: outcomeFromNumber(selected.number),
    overridden: selected.number !== locked.number,
    overrideReason:
      selected.number !== locked.number ? "INSUFFICIENT_WALLET_FUNDS" : null,
    locked,
    selected,
    candidates,
  };
}

export async function recordParityWalletOverride(
  tx: Prisma.TransactionClient,
  roundId: string,
  walletBalance: number,
  totals: ParityReferralTotals,
  selection: ParityOutcomeSelection
): Promise<void> {
  await tx.auditLog.create({
    data: {
      userId: null,
      role: "SYSTEM",
      action: "PARITY_WALLET_OVERRIDE",
      resource: roundId,
      metadata: JSON.stringify({
        before: selection.locked.number,
        after: selection.selected.number,
        beforeColor: selection.locked.color,
        afterColor: selection.selected.color,
        reason: selection.overrideReason ?? "INSUFFICIENT_WALLET_FUNDS",
        walletBalance: roundMoney(walletBalance),
        totalStake: totals.totalStake,
        totalPlatformFee: totals.totalPlatformFee,
        totalSystemShare: totals.totalSystemShare,
        originalPayout: selection.locked.winningPayout,
        originalProjectedBalance: selection.locked.projectedBalance,
        newPayout: selection.selected.winningPayout,
        newProjectedBalance: selection.selected.projectedBalance,
        affordable: selection.selected.affordable,
      }),
    },
  });
}
