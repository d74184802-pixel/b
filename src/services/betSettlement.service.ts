import { setWalletMovement } from "./walletMovement.service";
import { returnedWinnings } from "../utils/security/wallet";
import { Bet, Prisma } from "@prisma/client";
import { Outcome } from "./resultQueue.service";
import { calculatePlatformFee, distributeReferralCommission } from "./referralCommission.service";
import { GameColor } from "../utils/resultEngine";
import { applyWinFee } from "../utils/winFee";
import { adjustSystemWallet } from "./systemWallet.service";

const COLOR_MULTIPLIERS: Record<GameColor, number> = {
  RED: 2,
  GREEN: 2,
  VIOLET: 1.5,
};

export const calculateWinAmount = (
  bet: Pick<Bet, "type" | "color" | "number" | "amount">,
  outcome: Pick<Outcome, "color" | "number">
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
  tx: Prisma.TransactionClient,
  outcome: Outcome,
  roundId: string
) => {
  await tx.$queryRaw`SELECT id FROM "Bet" WHERE "roundId"=${roundId} AND status='PENDING' ORDER BY id FOR UPDATE`;
  const pendingBets = await tx.bet.findMany({ where: { roundId, status: "PENDING" } });
  let delta = 0;
  for (const bet of pendingBets) {
    const grossWin = calculateWinAmount(bet, outcome);
    const { netPayout, fee } = applyWinFee(grossWin);
    const status = grossWin > 0 ? "WIN" : "LOSS";

    await tx.bet.update({
      where: { id: bet.id },
      data: { status, winAmount: netPayout },
    });

    await distributeReferralCommission(tx, {
      id: bet.id,
      userId: bet.userId,
      amount: bet.amount,
    });

    if (netPayout > 0) {
      await setWalletMovement(tx, "FAST_PARITY_PAYOUT", bet.id);
      await tx.user.update({
        where: { id: bet.userId },
        data: { balance: { increment: netPayout }, withdrawableWinnings: { increment: returnedWinnings(bet.amount, bet.winningsStake, netPayout) } },
      });

    }
    delta += bet.amount - netPayout - calculatePlatformFee(bet.amount) + fee;
  }
  await adjustSystemWallet(tx, delta, "color");

  return { settled: pendingBets.length };
};
