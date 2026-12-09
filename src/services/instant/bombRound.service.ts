import { randomUUID } from "node:crypto";
import { setWalletMovement } from "../walletMovement.service";
import { InstantGameType } from "@prisma/client";
import { prisma } from "../../config/prisma";
import { emitWalletBalanceUpdate } from "../../socket/aviatorSocket";
import { pickBombMines, resolveBombPick } from "../../utils/instant/instant.math";
import { applyWinFee, roundMoney } from "../../utils/winFee";
import {
  creditUserBalance,
  debitUserBalance,
  returnedWinnings,
  WalletOperationError,
} from "../../utils/security/wallet";
import { applyGameHouseSettlement } from "../aviator/aviatorHouse.service";
import { InstantBetError } from "./instantBet.service";
import type { BombPlayBody } from "../../validators/instant.validator";

type BombRoundOutcome = {
  mines: number[];
  picks: number[];
  multiplier: number;
  targetMultiplier: number;
};

function readRound(outcome: unknown): BombRoundOutcome {
  const data = outcome as BombRoundOutcome;
  return {
    mines: Array.isArray(data.mines) ? data.mines : [],
    picks: Array.isArray(data.picks) ? data.picks : [],
    multiplier: typeof data.multiplier === "number" ? data.multiplier : 0,
    targetMultiplier:
      typeof data.targetMultiplier === "number" && data.targetMultiplier >= 1
        ? data.targetMultiplier
        : 1,
  };
}

async function getActiveRound(userId: string, roundId: string) {
  const bet = await prisma.instantBet.findUnique({ where: { id: roundId } });
  if (
    !bet ||
    bet.userId !== userId ||
    bet.game !== InstantGameType.BOMB ||
    bet.status !== "active"
  ) {
    throw new InstantBetError("Round not found or already finished", 404);
  }
  return bet;
}

export async function playBombRound(userId: string, body: BombPlayBody) {
  switch (body.action) {
    case "start":
      return startBombRound(userId, body.amount, body.targetMultiplier);
    case "pick":
      return pickBombTile(userId, body.roundId, body.tile);
    case "cashout":
      return cashoutBombRound(userId, body.roundId);
    default:
      throw new InstantBetError("Invalid bomb action");
  }
}

async function startBombRound(userId: string, amount: number, targetMultiplier: number) {
  const existing = await prisma.instantBet.findFirst({
    where: { userId, game: InstantGameType.BOMB, status: "active" },
    select: { id: true },
  });
  if (existing) {
    throw new InstantBetError("Finish your current bomb round first");
  }

  const mines = pickBombMines();
  const outcome: BombRoundOutcome = { mines, picks: [], multiplier: 0, targetMultiplier };

  try {
    const result = await prisma.$transaction(async (tx) => {
      const movementReference = randomUUID();
      await setWalletMovement(tx, "BOMB_STAKE", movementReference);
      const debit = await debitUserBalance(tx, userId, amount);
      const user = await tx.user.findUniqueOrThrow({
        where: { id: userId },
        select: { balance: true },
      });

      const bet = await tx.instantBet.create({
        data: {
          id: movementReference,
          userId,
          game: InstantGameType.BOMB,
          winningsStake: debit.winningsStake,
          amount,
          choice: { action: "start", targetMultiplier },
          outcome,
          status: "active",
        },
      });

      return { bet, balance: user.balance };
    });

    emitWalletBalanceUpdate(userId, result.balance);

    return {
      roundId: result.bet.id,
      status: "active" as const,
      amount,
      picks: [] as number[],
      multiplier: 0,
      targetMultiplier,
      balance: result.balance,
    };
  } catch (error) {
    if (error instanceof WalletOperationError) {
      throw new InstantBetError(error.message);
    }
    throw error;
  }
}

type BombSettlement = {
  balance: number;
  grossWin: number;
  netPayout: number;
  fee: number;
};

async function settleBombRoundInTx(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  betId: string,
  userId: string,
  amount: number,
  outcome: BombRoundOutcome,
  won: boolean,
): Promise<BombSettlement> {
  const grossWin = won ? roundMoney(amount * outcome.multiplier) : 0;
  const { netPayout, fee } = applyWinFee(grossWin);

  let balance = 0;
  if (netPayout > 0) {
    const bet = await tx.instantBet.findUniqueOrThrow({where:{id:betId},select:{winningsStake:true}});
    await setWalletMovement(tx, "BOMB_PAYOUT", betId);
    const user = await creditUserBalance(tx, userId, netPayout, returnedWinnings(amount, bet.winningsStake, netPayout));
    balance = user.balance;
  } else {
    const user = await tx.user.findUniqueOrThrow({
      where: { id: userId },
      select: { balance: true },
    });
    balance = user.balance;
  }

  await applyGameHouseSettlement(tx, "instant_bomb", {
    stake: amount,
    netPayout,
    winFee: fee,
  });

  await tx.instantBet.update({
    where: { id: betId },
    data: {
      choice: { picks: outcome.picks },
      outcome: { ...outcome, won, mines: outcome.mines },
      status: won ? "win" : "loss",
      grossWin,
      payout: netPayout,
    },
  });

  return { balance, grossWin, netPayout, fee };
}

async function pickBombTile(userId: string, roundId: string, tile: number) {
  const result = await prisma.$transaction(async (tx) => {
    const activeBet = await tx.instantBet.findUnique({ where: { id: roundId } });
    if (
      !activeBet ||
      activeBet.userId !== userId ||
      activeBet.game !== InstantGameType.BOMB ||
      activeBet.status !== "active"
    ) {
      throw new InstantBetError("Round not found or already finished", 404);
    }

    const activeRound = readRound(activeBet.outcome);

    if (activeRound.picks.includes(tile)) {
      throw new InstantBetError("Tile already picked");
    }

    const resolved = resolveBombPick({
      tile,
      mines: activeRound.mines,
      picks: activeRound.picks,
      targetMultiplier: activeRound.targetMultiplier,
    });

    if (resolved.hitMine) {
      const lossOutcome: BombRoundOutcome = {
        mines: resolved.mines,
        picks: resolved.picks,
        multiplier: 0,
        targetMultiplier: activeRound.targetMultiplier,
      };
      const settlement = await settleBombRoundInTx(
        tx,
        activeBet.id,
        userId,
        activeBet.amount,
        lossOutcome,
        false,
      );

      return {
        kind: "loss" as const,
        bet: activeBet,
        picks: resolved.picks,
        mines: resolved.mines,
        settlement,
      };
    }

    const outcome: BombRoundOutcome = {
      mines: resolved.mines,
      picks: resolved.picks,
      multiplier: resolved.multiplier,
      targetMultiplier: activeRound.targetMultiplier,
    };

    await tx.instantBet.update({
      where: { id: activeBet.id },
      data: { choice: { picks: resolved.picks }, outcome },
    });

    return {
      kind: "safe" as const,
      bet: activeBet,
      picks: resolved.picks,
      multiplier: resolved.multiplier,
    };
  });

  if (result.kind === "loss") {
    emitWalletBalanceUpdate(userId, result.settlement.balance);

    return {
      roundId: result.bet.id,
      status: "loss" as const,
      won: false,
      amount: result.bet.amount,
      picks: result.picks,
      multiplier: 0,
      mines: result.mines,
      grossWin: result.settlement.grossWin,
      payout: result.settlement.netPayout,
      fee: result.settlement.fee,
      netChange: roundMoney(result.settlement.netPayout - result.bet.amount),
      balance: result.settlement.balance,
    };
  }

  return {
    roundId: result.bet.id,
    status: "active" as const,
    safe: true,
    tile,
    picks: result.picks,
    multiplier: result.multiplier,
    canCashOut: result.multiplier > 0,
    amount: result.bet.amount,
  };
}

async function cashoutBombRound(userId: string, roundId: string) {
  const bet = await getActiveRound(userId, roundId);
  const round = readRound(bet.outcome);

  const won = round.multiplier > 0;

  return finishBombRound(
    bet.id,
    userId,
    bet.amount,
    {
      mines: round.mines,
      picks: round.picks,
      multiplier: round.multiplier,
      targetMultiplier: round.targetMultiplier,
    },
    won,
  );
}

async function finishBombRound(
  betId: string,
  userId: string,
  amount: number,
  outcome: BombRoundOutcome,
  won: boolean,
) {
  const grossWin = won ? roundMoney(amount * outcome.multiplier) : 0;
  const { netPayout, fee } = applyWinFee(grossWin);

  try {
    const result = await prisma.$transaction(async (tx) => {
      const settlement = await settleBombRoundInTx(tx, betId, userId, amount, outcome, won);
      return { balance: settlement.balance };
    });

    emitWalletBalanceUpdate(userId, result.balance);

    return {
      roundId: betId,
      status: won ? ("win" as const) : ("loss" as const),
      won,
      amount,
      picks: outcome.picks,
      multiplier: outcome.multiplier,
      mines: outcome.mines,
      grossWin,
      payout: netPayout,
      fee,
      netChange: roundMoney(netPayout - amount),
      balance: result.balance,
    };
  } catch (error) {
    if (error instanceof WalletOperationError) {
      throw new InstantBetError(error.message);
    }
    throw error;
  }
}
