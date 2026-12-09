import { setWalletMovement } from "../walletMovement.service";
import type { AviatorRound } from "@prisma/client";
import { prisma } from "../../config/prisma";
import {
  APP_SETTING_KEYS,
  AVIATOR_BETTING_SECONDS,
  AVIATOR_COOLDOWN_SECONDS,
  AVIATOR_RECENT_CRASHES_LIMIT,
} from "../../utils/aviator/aviator.constants";
import {
  createAviatorRoundId,
} from "../../utils/aviator/aviatorMath";
import { resolveAviatorCrashPoint } from "./aviatorRisk.service";
import type {
  AviatorCrashHistoryItem,
  AviatorRoundRecord,
} from "../../utils/aviator/aviator.types";
import { getAppSetting, setAppSetting } from "../appSetting.service";
import {
  getCachedAviatorRound,
  setCachedAviatorRound,
} from "./aviatorCache.service";

const toRoundRecord = (round: AviatorRound): AviatorRoundRecord => ({
  id: round.id,
  roundNumber: round.roundNumber,
  phase: round.phase,
  bettingEndsAt: round.bettingEndsAt,
  flyingStartedAt: round.flyingStartedAt,
  crashedAt: round.crashedAt,
  crashPoint: round.crashPoint,
});

export const getNextRoundNumber = async (): Promise<number> => {
  const latest = await prisma.aviatorRound.findFirst({
    orderBy: { roundNumber: "desc" },
    select: { roundNumber: true },
  });

  return (latest?.roundNumber ?? 0) + 1;
};

export const getActiveRoundId = async (): Promise<string | null> => {
  return getAppSetting(APP_SETTING_KEYS.aviatorActiveRoundId);
};

export const setActiveRoundId = async (roundId: string): Promise<void> => {
  await setAppSetting(APP_SETTING_KEYS.aviatorActiveRoundId, roundId);
};

export const getRoundById = async (
  roundId: string
): Promise<AviatorRoundRecord | null> => {
  const round = await prisma.aviatorRound.findUnique({
    where: { id: roundId },
  });

  return round ? toRoundRecord(round) : null;
};

export const getActiveRound = async (): Promise<AviatorRoundRecord | null> => {
  const activeRoundId = await getActiveRoundId();

  if (activeRoundId) {
    const round = await getRoundById(activeRoundId);

    if (round) {
      return round;
    }
  }

  const latest = await prisma.aviatorRound.findFirst({
    orderBy: { createdAt: "desc" },
  });

  if (!latest) {
    return null;
  }

  return toRoundRecord(latest);
};

/** In-memory round from the game loop — avoids 2+ DB reads per bet/cashout. */
export const resolveActiveRoundForGameplay =
  async (): Promise<AviatorRoundRecord | null> => {
    const cached = getCachedAviatorRound();
    if (cached) {
      return cached;
    }

    const round = await getActiveRound();
    if (round) {
      setCachedAviatorRound(round);
    }

    return round;
  };

let creatingBettingRound: Promise<AviatorRoundRecord> | null = null;

const isRoundNumberConflict = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  (error as { code: string }).code === "P2002";

const allocateBettingRound = async (): Promise<AviatorRoundRecord> => {
  const now = Date.now();

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const roundNumber = await getNextRoundNumber();

    try {
      const round = await prisma.aviatorRound.create({
        data: {
          id: createAviatorRoundId(),
          roundNumber,
          phase: "betting",
          bettingEndsAt: new Date(now + AVIATOR_BETTING_SECONDS * 1000),
        },
      });

      await setActiveRoundId(round.id);
      return toRoundRecord(round);
    } catch (error) {
      if (isRoundNumberConflict(error) && attempt < 4) {
        continue;
      }

      throw error;
    }
  }

  throw new Error("Failed to allocate aviator round number");
};

export const createBettingRound = (): Promise<AviatorRoundRecord> => {
  if (!creatingBettingRound) {
    creatingBettingRound = allocateBettingRound().finally(() => {
      creatingBettingRound = null;
    });
  }

  return creatingBettingRound;
};

export const updateRoundPhase = async (
  roundId: string,
  data: {
    phase: string;
    flyingStartedAt?: Date | null;
    crashedAt?: Date | null;
    crashPoint?: number | null;
    bettingEndsAt?: Date;
  }
): Promise<AviatorRoundRecord> => {
  const round = await prisma.aviatorRound.update({
    where: { id: roundId },
    data,
  });

  return toRoundRecord(round);
};

export const startFlyingPhase = async (
  roundId: string
): Promise<AviatorRoundRecord> => {
  const roundBets = await prisma.aviatorBet.findMany({
    where: {
      roundId,
      status: { in: ["pending", "active"] },
    },
    select: {
      amount: true,
      autoCashOut: true,
    },
  });

  const { crashPoint, riskAdjusted, overrideReason } =
    await resolveAviatorCrashPoint(roundBets);

  if (riskAdjusted) {
    console.warn(
      `[aviator] Crash capped to ${crashPoint}x for house protection (${overrideReason})`
    );
  }

  const flyingStartedAt = new Date();

  const round = await prisma.aviatorRound.update({
    where: { id: roundId },
    data: {
      phase: "flying",
      flyingStartedAt,
      crashPoint,
    },
  });

  await prisma.aviatorBet.updateMany({
    where: {
      roundId,
      status: "pending",
    },
    data: {
      status: "active",
    },
  });

  return toRoundRecord(round);
};

export const markRoundCrashed = async (
  roundId: string,
  crashPoint: number
): Promise<AviatorRoundRecord> => {
  const crashedAt = new Date();

  const round = await prisma.aviatorRound.update({
    where: { id: roundId },
    data: {
      phase: "crashed",
      crashedAt,
      crashPoint,
    },
  });

  return toRoundRecord(round);
};

export const markRoundCooldown = async (
  roundId: string
): Promise<AviatorRoundRecord> => {
  const round = await prisma.aviatorRound.update({
    where: { id: roundId },
    data: {
      phase: "cooldown",
    },
  });

  return toRoundRecord(round);
};

export const getRecentCrashes = async (): Promise<AviatorCrashHistoryItem[]> => {
  const rounds = await prisma.aviatorRound.findMany({
    where: {
      phase: { in: ["crashed", "cooldown"] },
      crashPoint: { not: null },
      crashedAt: { not: null },
    },
    orderBy: { crashedAt: "desc" },
    take: AVIATOR_RECENT_CRASHES_LIMIT,
    select: {
      id: true,
      roundNumber: true,
      crashPoint: true,
      crashedAt: true,
    },
  });

  return rounds
    .filter((round) => round.crashPoint != null && round.crashedAt != null)
    .map((round) => ({
      roundId: round.id,
      roundNumber: round.roundNumber,
      crashPoint: round.crashPoint as number,
      settledAt: round.crashedAt!.toISOString(),
    }));
};

export const isCooldownComplete = (round: AviatorRoundRecord): boolean => {
  if (!round.crashedAt) {
    return false;
  }

  return (
    Date.now() - round.crashedAt.getTime() >=
    AVIATOR_COOLDOWN_SECONDS * 1000
  );
};

export const refundPendingBetsForRound = async (roundId: string): Promise<void> => {
  await prisma.$transaction(async (tx) => {
    const pendingBets = await tx.aviatorBet.findMany({
      where: {
        roundId,
        status: "pending",
      },
    });

    for (const bet of pendingBets) {
      await setWalletMovement(tx, "AVIATOR_REFUND", bet.id);
      await tx.user.update({
        where: { id: bet.userId },
        data: { balance: { increment: bet.amount }, withdrawableWinnings: { increment: bet.winningsStake ?? 0 } },
      });

      await tx.aviatorBet.update({
        where: { id: bet.id },
        data: {
          status: "cancelled",
          settledAt: new Date(),
        },
      });
    }
  });
};

export const recoverActiveRoundOnStartup = async (): Promise<AviatorRoundRecord> => {
  let round = await getActiveRound();

  if (!round) {
    return createBettingRound();
  }

  const now = Date.now();

  if (round.phase === "betting") {
    if (now >= round.bettingEndsAt.getTime()) {
      return startFlyingPhase(round.id);
    }

    return round;
  }

  if (round.phase === "flying") {
    if (!round.crashPoint || !round.flyingStartedAt) {
      return startFlyingPhase(round.id);
    }

    return round;
  }

  if (round.phase === "crashed") {
    if (isCooldownComplete(round)) {
      return createBettingRound();
    }

    return round;
  }

  if (round.phase === "cooldown") {
    if (isCooldownComplete(round)) {
      return createBettingRound();
    }

    return round;
  }

  return createBettingRound();
};
