import { InstantGameType, Prisma } from "@prisma/client";

import { prisma } from "../config/prisma";

export const LEGACY_SYSTEM_WALLET_ID = "house-wallet";
export const DEFAULT_SYSTEM_WALLET_BALANCE = 5000;

export const SYSTEM_WALLET_GAMES = [
  "color",
  "parity",
  "sapre",
  "aviator",
  "instant_bomb",
  "instant_dice",
  "instant_plinko",
  "instant_wheel",
  "instant_roulette",
  "instant_andar_bahar",
  "instant_teen_patti",
  "instant_horse_racing",
  "instant_monopoly",
] as const;

export type SystemWalletGame = (typeof SYSTEM_WALLET_GAMES)[number];

const WALLET_IDS: Record<SystemWalletGame, string> = {
  color: "house-wallet-color",
  parity: "house-wallet-parity",
  sapre: "house-wallet-sapre",
  aviator: "house-wallet-aviator",
  instant_bomb: "house-wallet-instant-bomb",
  instant_dice: "house-wallet-instant-dice",
  instant_plinko: "house-wallet-instant-plinko",
  instant_wheel: "house-wallet-instant-wheel",
  instant_roulette: "house-wallet-instant-roulette",
  instant_andar_bahar: "house-wallet-instant-andar-bahar",
  instant_teen_patti: "house-wallet-instant-teen-patti",
  instant_horse_racing: "house-wallet-instant-horse-racing",
  instant_monopoly: "house-wallet-instant-monopoly",
};

export const SYSTEM_WALLET_LABELS: Record<SystemWalletGame, string> = {
  color: "Color game",
  parity: "Parity",
  sapre: "Sapre",
  aviator: "Aviator",
  instant_bomb: "Bomb",
  instant_dice: "Dice",
  instant_plinko: "Plinko",
  instant_wheel: "Wheel",
  instant_roulette: "Roulette",
  instant_andar_bahar: "Andar Bahar",
  instant_teen_patti: "Teen Patti",
  instant_horse_racing: "Horse Racing",
  instant_monopoly: "Monopoly",
};

export type SystemWalletRecord = {
  game: SystemWalletGame;
  label: string;
  id: string;
  balance: number;
  updatedAt: Date;
};

export const getSystemWalletId = (game: SystemWalletGame): string =>
  WALLET_IDS[game];

export const instantGameToWallet = (
  game: InstantGameType
): SystemWalletGame => {
  switch (game) {
    case InstantGameType.BOMB:
      return "instant_bomb";
    case InstantGameType.DICE:
      return "instant_dice";
    case InstantGameType.PLINKO:
      return "instant_plinko";
    case InstantGameType.WHEEL:
      return "instant_wheel";
    case InstantGameType.ROULETTE:
      return "instant_roulette";
    case InstantGameType.ANDAR_BAHAR:
      return "instant_andar_bahar";
    case InstantGameType.TEEN_PATTI:
      return "instant_teen_patti";
    case InstantGameType.HORSE_RACING:
      return "instant_horse_racing";
    case InstantGameType.MONOPOLY:
      return "instant_monopoly";
    default:
      return "instant_dice";
  }
};

const initialBalanceForGame = async (
  game: SystemWalletGame
): Promise<number> => {
  if (game === "parity" || game === "sapre") return 0;
  if (game !== "color") {
    return DEFAULT_SYSTEM_WALLET_BALANCE;
  }

  const legacy = await prisma.systemWallet.findUnique({
    where: { id: LEGACY_SYSTEM_WALLET_ID },
  });

  return legacy?.balance ?? DEFAULT_SYSTEM_WALLET_BALANCE;
};

export const ensureSystemWallet = async (
  game: SystemWalletGame
) => {
  const id = getSystemWalletId(game);
  const existing = await prisma.systemWallet.findUnique({ where: { id } });

  if (existing) {
    return existing;
  }

  return prisma.systemWallet.create({
    data: {
      id,
      balance: await initialBalanceForGame(game),
    },
  });
};

export const ensureAllSystemWallets = async (): Promise<SystemWalletRecord[]> =>
  listSystemWallets();

export const getSystemWalletBalance = async (
  game: SystemWalletGame
): Promise<number> => {
  const wallet = await ensureSystemWallet(game);
  return wallet.balance;
};

export const listSystemWallets = async (): Promise<SystemWalletRecord[]> => {
  await Promise.all(SYSTEM_WALLET_GAMES.map((game) => ensureSystemWallet(game)));

  const rows = await prisma.systemWallet.findMany({
    where: {
      id: { in: SYSTEM_WALLET_GAMES.map(getSystemWalletId) },
    },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));

  return SYSTEM_WALLET_GAMES.map((game) => {
    const wallet = byId.get(getSystemWalletId(game));

    if (!wallet) {
      throw new Error(`Missing system wallet for ${game}`);
    }

    return {
      game,
      label: SYSTEM_WALLET_LABELS[game],
      id: wallet.id,
      balance: wallet.balance,
      updatedAt: wallet.updatedAt,
    };
  });
};

const ensureSystemWalletInTx = async (
  tx: Prisma.TransactionClient,
  game: SystemWalletGame
) => {
  const id = getSystemWalletId(game);
  const existing = await tx.systemWallet.findUnique({ where: { id } });

  if (existing) {
    return existing;
  }

  return tx.systemWallet.create({
    data: {
      id,
      balance: DEFAULT_SYSTEM_WALLET_BALANCE,
    },
  });
};

export async function creditSystemWallet(
  tx: Prisma.TransactionClient,
  amount: number,
  game: SystemWalletGame
): Promise<void> {
  if (amount <= 0) {
    return;
  }

  const wallet = await ensureSystemWalletInTx(tx, game);

  await tx.systemWallet.update({
    where: { id: wallet.id },
    data: { balance: { increment: amount } },
  });
}

export async function debitSystemWallet(
  tx: Prisma.TransactionClient,
  amount: number,
  game: SystemWalletGame
): Promise<void> {
  if (amount <= 0) {
    return;
  }

  const wallet = await ensureSystemWalletInTx(tx, game);

  const result = await tx.systemWallet.updateMany({
    where: {
      id: wallet.id,
      balance: { gte: amount },
    },
    data: { balance: { decrement: amount } },
  });

  if (result.count === 0) {
    throw new Error(`Insufficient ${SYSTEM_WALLET_LABELS[game]} wallet balance`);
  }
}

/** Positive = credit house, negative = debit house. */
export async function adjustSystemWallet(
  tx: Prisma.TransactionClient,
  delta: number,
  game: SystemWalletGame
): Promise<void> {
  const rounded = Math.round(delta * 100) / 100;

  if (rounded > 0) {
    await creditSystemWallet(tx, rounded, game);
  } else if (rounded < 0) {
    await debitSystemWallet(tx, -rounded, game);
  }
}
