import { Bet, Prisma } from "@prisma/client";
import { prisma } from "../config/prisma";
import { Outcome } from "./resultQueue.service";
import { getActiveRoundId } from "./activeRound.service";
import { checkAndActivateReferralCode } from "./referral.service";
import { distributeReferralCommission } from "./referralCommission.service";
import { GameColor } from "../utils/resultEngine";

const COLOR_MULTIPLIERS: Record<GameColor, number> = {
  RED: 2,
  GREEN: 2,
  VIOLET: 1.5,
};

export const calculateWinAmount = (
  bet: Pick<Bet, "type" | "color" | "number" | "amount">,
  outcome: Outcome
): number => {
  const { number, color } = outcome;

  if (bet.type === "COLOR" && bet.color) {
    const normalized = bet.color.toUpperCase() as GameColor;

    if (normalized === color) {
      const multiplier = COLOR_MULTIPLIERS[normalized];

      if (multiplier) {
        return bet.amount * multiplier;
      }
    }
  }

  if (bet.type === "NUMBER" && bet.number === number) {
    if (color === "VIOLET") {
      return bet.amount * 4.5;
    }

    return bet.amount * 9;
  }

  return 0;
};

export const settleBetsForOutcome = async (
  outcome: Outcome,
  roundId: string = getActiveRoundId()
) => {
  const where: Prisma.BetWhereInput = {
    status: "PENDING",
    ...(roundId ? { roundId } : {}),
  };

  const pendingBets = await prisma.bet.findMany({ where });

  if (pendingBets.length === 0) {
    return { settled: 0 };
  }

  await prisma.$transaction(async (tx) => {
    for (const bet of pendingBets) {
      const winAmount = calculateWinAmount(bet, outcome);
      const status = winAmount > 0 ? "WIN" : "LOSS";

      await tx.bet.update({
        where: { id: bet.id },
        data: { status, winAmount },
      });

      await distributeReferralCommission(tx, {
        id: bet.id,
        userId: bet.userId,
        amount: bet.amount,
      });

      if (winAmount > 0) {
        await tx.user.update({
          where: { id: bet.userId },
          data: { balance: { increment: winAmount } },
        });
      }
    }
  });

  const winnerIds = [
    ...new Set(
      pendingBets
        .filter((bet) => calculateWinAmount(bet, outcome) > 0)
        .map((bet) => bet.userId)
    ),
  ];

  await Promise.all(
    winnerIds.map((userId) => checkAndActivateReferralCode(userId))
  );

  return { settled: pendingBets.length };
};
