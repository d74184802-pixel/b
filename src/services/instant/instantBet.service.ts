import { InstantGameType } from "@prisma/client";
import { prisma } from "../../config/prisma";
import { emitWalletBalanceUpdate } from "../../socket/aviatorSocket";
import {
  isPlinkoLossBucket,
  resolveDice,
  resolvePlinko,
  resolveWheel,
  type DiceChoice,
} from "../../utils/instant/instant.math";
import { applyWinFee, roundMoney } from "../../utils/winFee";
import {
  creditUserBalance,
  debitUserBalance,
  WalletOperationError,
} from "../../utils/security/wallet";
import { applyGameHouseSettlement } from "../aviator/aviatorHouse.service";
import { instantGameToWallet } from "../systemWallet.service";
import type {
  DicePlayBody,
  PlinkoPlayBody,
  WheelPlayBody,
} from "../../validators/instant.validator";

export class InstantBetError extends Error {
  constructor(
    message: string,
    readonly statusCode = 400
  ) {
    super(message);
    this.name = "InstantBetError";
  }
}

type PlayBody = DicePlayBody | PlinkoPlayBody | WheelPlayBody;

function resolveOutcome(game: InstantGameType, body: PlayBody) {
  switch (game) {
    case InstantGameType.DICE:
      return resolveDice({
        mode: (body as DicePlayBody).mode,
        value: (body as DicePlayBody).value,
      });
    case InstantGameType.PLINKO:
      return resolvePlinko({});
    case InstantGameType.WHEEL:
      return resolveWheel({});
    default:
      throw new InstantBetError("Unsupported game");
  }
}

function buildChoice(game: InstantGameType, body: PlayBody): DiceChoice | Record<string, never> {
  switch (game) {
    case InstantGameType.DICE:
      return {
        mode: (body as DicePlayBody).mode,
        ...((body as DicePlayBody).value !== undefined ? { value: (body as DicePlayBody).value } : {}),
      };
    default:
      return {};
  }
}

export async function playInstantGame(input: {
  userId: string;
  game: InstantGameType;
  body: PlayBody;
}) {
  const rawOutcome = resolveOutcome(input.game, input.body);
  const grossWin = roundMoney(input.body.amount * rawOutcome.multiplier);
  const { netPayout, fee } = applyWinFee(grossWin);
  const won =
    input.game === InstantGameType.PLINKO && "bucket" in rawOutcome
      ? !isPlinkoLossBucket(rawOutcome.bucket)
      : netPayout > input.body.amount;
  const outcome = { ...rawOutcome, won };
  const choice = buildChoice(input.game, input.body);

  try {
    const result = await prisma.$transaction(async (tx) => {
      await debitUserBalance(tx, input.userId, input.body.amount);

      let userBalance = 0;

      if (netPayout > 0) {
        const user = await creditUserBalance(tx, input.userId, netPayout);
        userBalance = user.balance;
      } else {
        const user = await tx.user.findUniqueOrThrow({
          where: { id: input.userId },
          select: { balance: true },
        });
        userBalance = user.balance;
      }

      await applyGameHouseSettlement(tx, instantGameToWallet(input.game), {
        stake: input.body.amount,
        netPayout,
        winFee: fee,
      });

      const bet = await tx.instantBet.create({
        data: {
          userId: input.userId,
          game: input.game,
          amount: input.body.amount,
          choice,
          outcome,
          status: won ? "win" : "loss",
          grossWin,
          payout: netPayout,
        },
      });

      return { bet, balance: userBalance };
    });

    emitWalletBalanceUpdate(input.userId, result.balance);

    return {
      betId: result.bet.id,
      game: input.game,
      choice,
      outcome,
      won,
      amount: input.body.amount,
      grossWin,
      payout: netPayout,
      fee,
      netChange: roundMoney(netPayout - input.body.amount),
      balance: result.balance,
    };
  } catch (error) {
    if (error instanceof WalletOperationError) {
      throw new InstantBetError(error.message);
    }
    throw error;
  }
}
