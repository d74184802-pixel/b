import type { User } from "@prisma/client";
import { multiplierAtElapsedMs } from "./aviatorMath";
import type {
  AviatorBetRecord,
  AviatorBetSlot,
  AviatorBetStatus,
  AviatorPhase,
  AviatorRoundRecord,
  PublicAviatorBet,
  PublicAviatorCashout,
  PublicAviatorRound,
} from "./aviator.types";

const normalizePhase = (phase: string): AviatorPhase => {
  if (
    phase === "flying" ||
    phase === "crashed" ||
    phase === "cooldown"
  ) {
    return phase;
  }

  return "betting";
};

const normalizeBetStatus = (status: string): AviatorBetStatus => {
  if (
    status === "active" ||
    status === "cashed_out" ||
    status === "lost" ||
    status === "cancelled"
  ) {
    return status;
  }

  return "pending";
};

export const getCurrentMultiplier = (
  round: AviatorRoundRecord,
  now = Date.now()
): number => {
  const phase = normalizePhase(round.phase);

  if (phase === "betting" || phase === "cooldown") {
    return 1;
  }

  if (phase === "crashed") {
    return round.crashPoint ?? 1;
  }

  if (!round.flyingStartedAt) {
    return 1;
  }

  const elapsed = now - round.flyingStartedAt.getTime();
  const multiplier = multiplierAtElapsedMs(elapsed);

  if (round.crashPoint != null) {
    return Math.min(multiplier, round.crashPoint);
  }

  return multiplier;
};

export const toPublicRound = (
  round: AviatorRoundRecord,
  options?: { revealCrashPoint?: boolean; now?: number }
): PublicAviatorRound => {
  const phase = normalizePhase(round.phase);
  const revealCrash =
    options?.revealCrashPoint === true || phase === "crashed";

  return {
    id: round.id,
    roundNumber: round.roundNumber,
    phase,
    bettingEndsAt: round.bettingEndsAt.toISOString(),
    flyingStartedAt: round.flyingStartedAt?.toISOString(),
    crashedAt: round.crashedAt?.toISOString(),
    crashPoint: revealCrash ? round.crashPoint : null,
    currentMultiplier: getCurrentMultiplier(round, options?.now),
    serverTime: new Date(options?.now ?? Date.now()).toISOString(),
  };
};

export const toPublicBet = (bet: AviatorBetRecord): PublicAviatorBet => ({
  id: bet.id,
  roundId: bet.roundId,
  slot: bet.slot === 2 ? 2 : 1,
  amount: bet.amount,
  autoCashOut: bet.autoCashOut,
  status: normalizeBetStatus(bet.status),
  cashOutMultiplier: bet.cashOutMultiplier,
  payout: bet.payout,
  placedAt: bet.placedAt.toISOString(),
});

export const maskPlayerName = (user: Pick<User, "name" | "phone">): string => {
  const source = user.name?.trim() || user.phone?.trim() || "Player";

  if (source.length <= 2) {
    return `${source[0] ?? "P"}***`;
  }

  return `${source[0]}***${source[source.length - 1]}`;
};

export const toPublicCashout = (input: {
  betId: string;
  user: Pick<User, "name" | "phone">;
  multiplier: number;
  winAmount: number;
  slot: AviatorBetSlot;
}): PublicAviatorCashout => ({
  id: input.betId,
  player: maskPlayerName(input.user),
  multiplier: input.multiplier,
  winAmount: input.winAmount,
  slot: input.slot,
});
