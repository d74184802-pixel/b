import { prisma } from "../../config/prisma";
import { AVIATOR_LOOP_INTERVAL_MS } from "../../utils/aviator/aviator.constants";
import { getCurrentMultiplier, toPublicRound } from "../../utils/aviator/aviatorPresentation";
import type {
  AviatorRoundRecord,
  PublicAviatorBet,
} from "../../utils/aviator/aviator.types";
import {
  getCachedAviatorRound,
  setCachedAviatorRound,
} from "./aviatorCache.service";
import {
  emitAviatorCrash,
  emitAviatorRound,
  emitAviatorSettled,
  emitAviatorTick,
  emitWalletBalanceUpdate,
} from "../../socket/aviatorSocket";
import {
  processAutoCashoutsForRound,
  settleUncashedBetsAsLost,
} from "./aviatorBet.service";
import { pushLiveCashout } from "./aviatorLiveFeed.service";
import { isAviatorPaused } from "./aviatorMaintenance.service";
import {
  createBettingRound,
  getActiveRound,
  isCooldownComplete,
  markRoundCooldown,
  markRoundCrashed,
  recoverActiveRoundOnStartup,
  startFlyingPhase,
} from "./aviatorRound.service";

let loopHandle: ReturnType<typeof setInterval> | null = null;
let isTickInProgress = false;

const refreshCachedRound = (round: AviatorRoundRecord): void => {
  setCachedAviatorRound(round);
};

const broadcastRound = (round: AviatorRoundRecord): void => {
  refreshCachedRound(round);
  emitAviatorRound(toPublicRound(round));
};

const handleSettlements = (
  settlements: Array<{
    userId: string;
    bet: PublicAviatorBet;
    updatedBalance: number;
    winAmount?: number;
  }>
): void => {
  for (const settlement of settlements) {
    emitAviatorSettled(settlement.userId, {
      bet: settlement.bet,
      updatedBalance: settlement.updatedBalance,
      winAmount: settlement.winAmount,
    });
    emitWalletBalanceUpdate(settlement.userId, settlement.updatedBalance);
  }
};

const tickRound = async (round: AviatorRoundRecord): Promise<AviatorRoundRecord> => {
  const now = Date.now();

  if (round.phase === "betting") {
    if (now < round.bettingEndsAt.getTime()) {
      return round;
    }

    const flyingRound = await startFlyingPhase(round.id);
    broadcastRound(flyingRound);
    emitAviatorTick({
      roundId: flyingRound.id,
      multiplier: 1,
      phase: "flying",
    });

    return flyingRound;
  }

  if (round.phase === "flying") {
    const multiplier = getCurrentMultiplier(round, now);
    const crashPoint = round.crashPoint ?? 1;

    const autoResults = await processAutoCashoutsForRound(round, multiplier);

    for (const result of autoResults) {
      pushLiveCashout(result.publicCashout);
      handleSettlements([
        {
          userId: result.userId,
          bet: result.bet,
          updatedBalance: result.updatedBalance,
          winAmount: result.bet.payout,
        },
      ]);
    }

    emitAviatorTick({
      roundId: round.id,
      multiplier,
      phase: "flying",
    });

    if (multiplier >= crashPoint) {
      const crashedRound = await markRoundCrashed(round.id, crashPoint);
      const lostSettlements = await settleUncashedBetsAsLost(round.id);

      emitAviatorCrash({
        roundId: crashedRound.id,
        crashPoint,
      });

      broadcastRound(crashedRound);

      for (const lost of lostSettlements) {
        const user = await prisma.user.findUnique({
          where: { id: lost.userId },
          select: { balance: true },
        });

        if (!user) {
          continue;
        }

        emitAviatorSettled(lost.userId, {
          bet: lost.bet,
          updatedBalance: user.balance,
        });
        emitWalletBalanceUpdate(lost.userId, user.balance);
      }

      const cooldownRound = await markRoundCooldown(crashedRound.id);
      return cooldownRound;
    }

    refreshCachedRound({ ...round, phase: "flying" });
    return round;
  }

  if (round.phase === "crashed" || round.phase === "cooldown") {
    if (isCooldownComplete(round)) {
      const nextRound = await createBettingRound();
      broadcastRound(nextRound);
      return nextRound;
    }

    return round;
  }

  return round;
};

const runLoopTick = async (): Promise<void> => {
  if (isTickInProgress) {
    return;
  }

  isTickInProgress = true;

  try {
    if (await isAviatorPaused()) {
      return;
    }

    let round = getCachedAviatorRound() ?? (await getActiveRound());

    if (!round) {
      round = await createBettingRound();
      broadcastRound(round);
      return;
    }

    round = await tickRound(round);
    refreshCachedRound(round);
  } catch (error) {
    console.error("Aviator loop tick failed", error);
  } finally {
    isTickInProgress = false;
  }
};

export const startAviatorLoop = async (): Promise<void> => {
  if (loopHandle) {
    return;
  }

  const round = await recoverActiveRoundOnStartup();
  refreshCachedRound(round);
  emitAviatorRound(toPublicRound(round));

  loopHandle = setInterval(() => {
    void runLoopTick();
  }, AVIATOR_LOOP_INTERVAL_MS);
};

export const stopAviatorLoop = (): void => {
  if (loopHandle) {
    clearInterval(loopHandle);
    loopHandle = null;
  }
};

export const notifyAviatorCashout = (input: {
  userId: string;
  bet: Parameters<typeof emitAviatorSettled>[1]["bet"];
  updatedBalance: number;
  publicCashout: Parameters<typeof pushLiveCashout>[0] | null;
  winAmount?: number;
}): void => {
  if (input.publicCashout) {
    pushLiveCashout(input.publicCashout);
  }

  emitAviatorSettled(input.userId, {
    bet: input.bet,
    updatedBalance: input.updatedBalance,
    winAmount: input.winAmount,
  });
  emitWalletBalanceUpdate(input.userId, input.updatedBalance);
};
