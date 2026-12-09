import { randomUUID } from "node:crypto";
import { setWalletMovement } from "../walletMovement.service";
import { Prisma } from "@prisma/client";
import { prisma } from "../../config/prisma";
import {
  AVIATOR_HIGH_PAYOUT_AUDIT_THRESHOLD,
  AVIATOR_MAX_AUTO_CASHOUT,
  AVIATOR_MAX_BET,
  AVIATOR_MIN_AUTO_CASHOUT,
  AVIATOR_MIN_BET,
} from "../../utils/aviator/aviator.constants";
import { computePayout } from "../../utils/aviator/aviatorMath";
import { applyWinFee } from "../../utils/winFee";
import { applyAviatorHouseSettlement } from "./aviatorHouse.service";
import {
  getCurrentMultiplier,
  toPublicBet,
  toPublicCashout,
} from "../../utils/aviator/aviatorPresentation";
import type {
  AviatorBetRecord,
  AviatorBetSlot,
  AviatorRoundRecord,
  PublicAviatorBet,
  PublicAviatorCashout,
} from "../../utils/aviator/aviator.types";
import {
  creditUserBalance,
  debitUserBalance,
  returnedWinnings,
  WalletOperationError,
} from "../../utils/security/wallet";
import { logAudit } from "../audit.service";
import { resolveActiveRoundForGameplay } from "./aviatorRound.service";

const toBetRecord = (bet: {
  id: string;
  userId: string;
  roundId: string;
  slot: number;
  amount: number;
  autoCashOut: number | null;
  status: string;
  cashOutMultiplier: number | null;
  payout: number;
  placedAt: Date;
  settledAt: Date | null;
}): AviatorBetRecord => ({
  id: bet.id,
  userId: bet.userId,
  roundId: bet.roundId,
  slot: bet.slot,
  amount: bet.amount,
  autoCashOut: bet.autoCashOut,
  status: bet.status,
  cashOutMultiplier: bet.cashOutMultiplier,
  payout: bet.payout,
  placedAt: bet.placedAt,
  settledAt: bet.settledAt,
});

export class AviatorBetError extends Error {
  constructor(
    message: string,
    readonly statusCode = 400
  ) {
    super(message);
    this.name = "AviatorBetError";
  }
}

export const getUserBetsForRound = async (
  userId: string,
  roundId: string
): Promise<PublicAviatorBet[]> => {
  const bets = await prisma.aviatorBet.findMany({
    where: { userId, roundId },
    orderBy: { slot: "asc" },
  });

  return bets.map(toPublicBet);
};

export const placeAviatorBet = async (input: {
  userId: string;
  roundId: string;
  slot: AviatorBetSlot;
  amount: number;
  autoCashOut?: number;
}): Promise<{ bet: PublicAviatorBet; updatedBalance: number; maskedPlayer: string }> => {
  if (input.amount < AVIATOR_MIN_BET || input.amount > AVIATOR_MAX_BET) {
    throw new AviatorBetError(
      `Bet amount must be between ${AVIATOR_MIN_BET} and ${AVIATOR_MAX_BET}`
    );
  }

  if (input.autoCashOut != null) {
    if (
      input.autoCashOut < AVIATOR_MIN_AUTO_CASHOUT ||
      input.autoCashOut > AVIATOR_MAX_AUTO_CASHOUT
    ) {
      throw new AviatorBetError(
        `Auto cash-out must be between ${AVIATOR_MIN_AUTO_CASHOUT} and ${AVIATOR_MAX_AUTO_CASHOUT}`
      );
    }
  }

  const round = await resolveActiveRoundForGameplay();

  if (!round || round.id !== input.roundId) {
    throw new AviatorBetError("Round not found");
  }

  if (round.phase !== "betting") {
    throw new AviatorBetError("Betting is closed");
  }

  if (Date.now() >= round.bettingEndsAt.getTime()) {
    throw new AviatorBetError("Betting is closed");
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.aviatorBet.findUnique({
        where: {
          userId_roundId_slot: {
            userId: input.userId,
            roundId: input.roundId,
            slot: input.slot,
          },
        },
      });

      if (existing && existing.status !== "cancelled") {
        throw new AviatorBetError("Already have bet on this panel");
      }

      if (existing?.status === "cancelled") {
        await tx.aviatorBet.delete({
          where: { id: existing.id },
        });
      }

      const movementReference = randomUUID();
      await setWalletMovement(tx, "AVIATOR_STAKE", movementReference);
      const user = await debitUserBalance(tx, input.userId, input.amount);

      const bet = await tx.aviatorBet.create({
        include: { user: { select: { phone: true } } },
        data: {
          id: movementReference,
          winningsStake: user.winningsStake,
          userId: input.userId,
          roundId: input.roundId,
          slot: input.slot,
          amount: input.amount,
          autoCashOut: input.autoCashOut ?? null,
          status: "pending",
        },
      });

      return {
        bet: toPublicBet(toBetRecord(bet)),
        maskedPlayer: "***" + bet.user.phone.slice(-3),
        updatedBalance: user.balance,
      };
    });

    return result;
  } catch (error) {
    if (error instanceof AviatorBetError) {
      throw error;
    }

    if (error instanceof WalletOperationError) {
      throw new AviatorBetError(error.message);
    }

    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      throw new AviatorBetError("Already have bet on this panel");
    }

    throw error;
  }
};

export const settleBetAsLost = async (
  betId: string
): Promise<PublicAviatorBet | null> => {
  return prisma.$transaction(async (tx) => {
    const bet = await tx.aviatorBet.findFirst({
      where: {
        id: betId,
        status: { in: ["pending", "active"] },
      },
    });

    if (!bet) {
      return null;
    }

    const updated = await tx.aviatorBet.updateMany({
      where: {
        id: betId,
        status: { in: ["pending", "active"] },
      },
      data: {
        status: "lost",
        payout: 0,
        settledAt: new Date(),
      },
    });

    if (updated.count === 0) {
      return null;
    }

    await applyAviatorHouseSettlement(tx, {
      stake: bet.amount,
      netPayout: 0,
    });

    const settled = await tx.aviatorBet.findUniqueOrThrow({
      where: { id: betId },
    });

    return toPublicBet(toBetRecord(settled));
  });
};

export const cashOutAviatorBet = async (input: {
  userId: string;
  roundId: string;
  betId: string;
  multiplier?: number;
  isAuto?: boolean;
}): Promise<{
  bet: PublicAviatorBet;
  multiplier: number;
  updatedBalance: number;
  publicCashout: PublicAviatorCashout | null;
}> => {
  const round = await resolveActiveRoundForGameplay();

  if (!round || round.id !== input.roundId) {
    throw new AviatorBetError("Round not found");
  }

  if (round.phase !== "flying") {
    throw new AviatorBetError("Cannot cash out right now");
  }

  const serverMultiplier =
    input.multiplier ?? getCurrentMultiplier(round);

  if (serverMultiplier < 1.01) {
    throw new AviatorBetError("Too early to cash out");
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const bet = await tx.aviatorBet.findFirst({
        where: {
          id: input.betId,
          userId: input.userId,
          roundId: input.roundId,
          status: { in: ["pending", "active"] },
        },
      });

      if (!bet) {
        throw new AviatorBetError("Bet not found or already settled");
      }

      const cashOutMultiplier =
        input.isAuto && bet.autoCashOut != null
          ? bet.autoCashOut
          : serverMultiplier;

      const grossPayout = computePayout(bet.amount, cashOutMultiplier);
      const { netPayout: payout, fee: winFee } = applyWinFee(grossPayout);

      const settled = await tx.aviatorBet.updateMany({
        where: {
          id: bet.id,
          status: { in: ["pending", "active"] },
        },
        data: {
          status: "cashed_out",
          cashOutMultiplier,
          payout,
          settledAt: new Date(),
        },
      });

      if (settled.count === 0) {
        throw new AviatorBetError("Bet already settled");
      }

      await setWalletMovement(tx, "AVIATOR_PAYOUT", bet.id);
      const user = await creditUserBalance(tx, input.userId, payout, returnedWinnings(bet.amount, bet.winningsStake, payout));

      await applyAviatorHouseSettlement(tx, {
        stake: bet.amount,
        netPayout: payout,
        winFee,
      });

      const settledAt = new Date();

      return {
        bet: toPublicBet(
          toBetRecord({
            ...bet,
            status: "cashed_out",
            cashOutMultiplier,
            payout,
            settledAt,
          })
        ),
        multiplier: cashOutMultiplier,
        updatedBalance: user.balance,
        payout,
        slot: (bet.slot === 2 ? 2 : 1) as AviatorBetSlot,
        betId: bet.id,
      };
    });

    const userProfile = await prisma.user.findUnique({
      where: { id: input.userId },
      select: { name: true, phone: true },
    });

    if (result.payout >= AVIATOR_HIGH_PAYOUT_AUDIT_THRESHOLD) {
      void logAudit({
        userId: input.userId,
        action: "AVIATOR_HIGH_PAYOUT",
        resource: "aviator_bet",
        metadata: {
          betId: result.betId,
          roundId: input.roundId,
          payout: result.payout,
          multiplier: result.multiplier,
          auto: input.isAuto === true,
        },
      }).catch((error) => {
        console.error("Aviator audit log failed", error);
      });
    }

    return {
      bet: result.bet,
      multiplier: result.multiplier,
      updatedBalance: result.updatedBalance,
      publicCashout: userProfile
        ? toPublicCashout({
            betId: result.betId,
            user: userProfile,
            multiplier: result.multiplier,
            winAmount: result.payout,
            slot: result.slot,
          })
        : null,
    };
  } catch (error) {
    if (error instanceof AviatorBetError) {
      throw error;
    }

    if (error instanceof WalletOperationError) {
      throw new AviatorBetError(error.message);
    }

    throw error;
  }
};

export const processAutoCashoutsForRound = async (
  round: AviatorRoundRecord,
  currentMultiplier: number
): Promise<
  Array<{
    userId: string;
    bet: PublicAviatorBet;
    updatedBalance: number;
    publicCashout: PublicAviatorCashout;
    multiplier: number;
  }>
> => {
  if (currentMultiplier < AVIATOR_MIN_AUTO_CASHOUT) {
    return [];
  }

  const candidates = await prisma.aviatorBet.findMany({
    where: {
      roundId: round.id,
      status: { in: ["pending", "active"] },
      autoCashOut: {
        not: null,
        lte: currentMultiplier,
      },
    },
    select: { id: true, userId: true, autoCashOut: true },
    take: 50,
  });

  const results: Array<{
    userId: string;
    bet: PublicAviatorBet;
    updatedBalance: number;
    publicCashout: PublicAviatorCashout;
    multiplier: number;
  }> = [];

  for (const candidate of candidates) {
    if (!candidate.autoCashOut) {
      continue;
    }

    try {
      const settled = await cashOutAviatorBet({
        userId: candidate.userId,
        roundId: round.id,
        betId: candidate.id,
        multiplier: candidate.autoCashOut,
        isAuto: true,
      });

      results.push({
        userId: candidate.userId,
        bet: settled.bet,
        updatedBalance: settled.updatedBalance,
        publicCashout: settled.publicCashout!,
        multiplier: settled.multiplier,
      });
    } catch (error) {
      if (!(error instanceof AviatorBetError)) {
        console.error("Aviator auto cash-out failed", error);
      }
    }
  }

  return results;
};

export const settleUncashedBetsAsLost = async (
  roundId: string
): Promise<Array<{ userId: string; bet: PublicAviatorBet }>> => {
  const uncashed = await prisma.aviatorBet.findMany({
    where: {
      roundId,
      status: { in: ["pending", "active"] },
    },
  });

  const results: Array<{ userId: string; bet: PublicAviatorBet }> = [];

  for (const bet of uncashed) {
    const settled = await settleBetAsLost(bet.id);

    if (settled) {
      results.push({ userId: bet.userId, bet: settled });
    }
  }

  return results;
};

const mapAviatorHistoryStatus = (status?: string): string | undefined => {
  if (!status) {
    return undefined;
  }

  const value = status.toLowerCase();

  if (value === "win") {
    return "cashed_out";
  }

  if (value === "loss") {
    return "lost";
  }

  if (value === "pending") {
    return "pending";
  }

  return value;
};

export const getAviatorHistory = async (input: {
  userId: string;
  page: number;
  limit: number;
  status?: string;
  crashesLimit?: number;
}) => {
  const skip = (input.page - 1) * input.limit;
  const mappedStatus = mapAviatorHistoryStatus(input.status);

  const betWhere = {
    userId: input.userId,
    ...(mappedStatus
      ? mappedStatus === "pending"
        ? { status: { in: ["pending", "active"] } }
        : { status: mappedStatus }
      : {}),
  };

  const [crashes, bets, betTotal] = await Promise.all([
    prisma.aviatorRound.findMany({
      where: {
        crashPoint: { not: null },
        crashedAt: { not: null },
      },
      orderBy: { crashedAt: "desc" },
      take: input.crashesLimit ?? 20,
      select: {
        id: true,
        roundNumber: true,
        crashPoint: true,
        crashedAt: true,
      },
    }),
    prisma.aviatorBet.findMany({
      where: betWhere,
      orderBy: { placedAt: "desc" },
      take: input.limit,
      skip,
    }),
    prisma.aviatorBet.count({ where: betWhere }),
  ]);

  const totalPages = betTotal === 0 ? 0 : Math.ceil(betTotal / input.limit);

  return {
    game: "aviator" as const,
    crashes: crashes
      .filter((round) => round.crashPoint != null && round.crashedAt != null)
      .map((round) => ({
        roundId: round.id,
        roundNumber: round.roundNumber,
        crashPoint: round.crashPoint as number,
        settledAt: round.crashedAt!.toISOString(),
      })),
    bets: bets.map((bet) => toPublicBet(toBetRecord(bet))),
    pagination: {
      page: input.page,
      limit: input.limit,
      total: betTotal,
      totalPages,
    },
  };
};
