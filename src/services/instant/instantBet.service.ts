import { randomUUID } from "node:crypto";
import { setWalletMovement } from "../walletMovement.service";
import { InstantGameType, Prisma } from "@prisma/client";
import { prisma } from "../../config/prisma";
import { emitWalletBalanceUpdate } from "../../socket/aviatorSocket";
import {
  resolveAndarBahar,
  resolveDice,
  resolveHorseRacing,
  resolveMonopoly,
  resolvePlinko,
  resolveRoulette,
  resolveTeenPatti,
  resolveWheel,
  type DiceChoice,
} from "../../utils/instant/instant.math";
import { applyWinFee, roundMoney } from "../../utils/winFee";
import {
  creditUserBalance,
  debitUserBalance,
  returnedWinnings,
  WalletOperationError,
} from "../../utils/security/wallet";
import { applyGameHouseSettlement } from "../aviator/aviatorHouse.service";
import { instantGameToWallet } from "../systemWallet.service";
import type {
  AndarBaharPlayBody,
  DicePlayBody,
  HorseRacingPlayBody,
  MonopolyPlayBody,
  PlinkoPlayBody,
  RoulettePlayBody,
  TeenPattiPlayBody,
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

type PlayBody =
  | DicePlayBody
  | PlinkoPlayBody
  | WheelPlayBody
  | RoulettePlayBody
  | AndarBaharPlayBody
  | TeenPattiPlayBody
  | HorseRacingPlayBody
  | MonopolyPlayBody;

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
    case InstantGameType.ROULETTE:
      return resolveRoulette({
        bet: (body as RoulettePlayBody).bet,
        number: (body as RoulettePlayBody).number,
      });
    case InstantGameType.ANDAR_BAHAR:
      return resolveAndarBahar({ side: (body as AndarBaharPlayBody).side });
    case InstantGameType.TEEN_PATTI:
      return resolveTeenPatti({ bet: (body as TeenPattiPlayBody).bet });
    case InstantGameType.HORSE_RACING:
      return resolveHorseRacing({ horse: (body as HorseRacingPlayBody).horse });
    case InstantGameType.MONOPOLY:
      return resolveMonopoly({});
    default:
      throw new InstantBetError("Unsupported game");
  }
}

function buildChoice(game: InstantGameType, body: PlayBody): Prisma.InputJsonObject {
  switch (game) {
    case InstantGameType.DICE:
      return {
        mode: (body as DicePlayBody).mode,
        ...((body as DicePlayBody).value !== undefined ? { value: (body as DicePlayBody).value } : {}),
      };
    case InstantGameType.ROULETTE:
      return {
        bet: (body as RoulettePlayBody).bet,
        ...((body as RoulettePlayBody).number !== undefined
          ? { number: (body as RoulettePlayBody).number }
          : {}),
      };
    case InstantGameType.ANDAR_BAHAR:
      return { side: (body as AndarBaharPlayBody).side };
    case InstantGameType.TEEN_PATTI:
      return { bet: (body as TeenPattiPlayBody).bet };
    case InstantGameType.HORSE_RACING:
      return { horse: (body as HorseRacingPlayBody).horse };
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
    "won" in rawOutcome ? Boolean(rawOutcome.won) : netPayout > input.body.amount;
  const outcome = { ...rawOutcome, won };
  const choice = buildChoice(input.game, input.body);

  try {
    const result = await prisma.$transaction(async (tx) => {
      const movementReference = randomUUID();
      await setWalletMovement(tx, `${input.game}_STAKE`, movementReference);
      const debit = await debitUserBalance(tx, input.userId, input.body.amount);

      let userBalance = 0;

      if (netPayout > 0) {
        await setWalletMovement(tx, `${input.game}_PAYOUT`, movementReference);
        const user = await creditUserBalance(tx, input.userId, netPayout, returnedWinnings(input.body.amount, debit.winningsStake, netPayout));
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
          id: movementReference,
          userId: input.userId,
          game: input.game,
          winningsStake: debit.winningsStake,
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
