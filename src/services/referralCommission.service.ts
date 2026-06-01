import { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma";

export const PLATFORM_FEE_RATE = 0.1;

const LEVEL_COMMISSION_RATES = [0.3, 0.2, 0.1] as const;
const SYSTEM_WALLET_ID = "house-wallet";
const DEFAULT_SYSTEM_BALANCE = 5000;

type DbClient = Prisma.TransactionClient | typeof prisma;

const roundMoney = (value: number) => Math.round(value * 100) / 100;

export async function getReferralUplines(
  userId: string,
  client: DbClient = prisma
): Promise<string[]> {
  const uplines: string[] = [];
  let currentUserId = userId;

  for (let level = 0; level < 3; level += 1) {
    const user = await client.user.findUnique({
      where: { id: currentUserId },
      select: { referredById: true },
    });

    if (!user?.referredById) {
      break;
    }

    uplines.push(user.referredById);
    currentUserId = user.referredById;
  }

  return uplines;
}

export function splitReferralFee(fee: number, uplineCount: number) {
  const payingLevels = Math.min(Math.max(uplineCount, 0), 3);
  const referrerCommissions = Array.from({ length: payingLevels }, (_, index) =>
    roundMoney(fee * LEVEL_COMMISSION_RATES[index])
  );
  const referrerTotal = roundMoney(
    referrerCommissions.reduce((sum, amount) => sum + amount, 0)
  );
  const systemShare = roundMoney(fee - referrerTotal);

  return { referrerCommissions, systemShare };
}

async function creditSystemWallet(
  tx: Prisma.TransactionClient,
  amount: number
): Promise<void> {
  if (amount <= 0) {
    return;
  }

  const wallet =
    (await tx.systemWallet.findFirst({ orderBy: { updatedAt: "desc" } })) ??
    (await tx.systemWallet.create({
      data: { id: SYSTEM_WALLET_ID, balance: DEFAULT_SYSTEM_BALANCE },
    }));

  await tx.systemWallet.update({
    where: { id: wallet.id },
    data: { balance: { increment: amount } },
  });
}

/** Distribute 10% platform fee to up to 3 uplines; remainder to system wallet. */
export async function distributeReferralCommission(
  tx: Prisma.TransactionClient,
  userId: string,
  betAmount: number
): Promise<void> {
  if (betAmount <= 0) {
    return;
  }

  const fee = roundMoney(betAmount * PLATFORM_FEE_RATE);
  if (fee <= 0) {
    return;
  }

  const uplines = await getReferralUplines(userId, tx);
  const { referrerCommissions, systemShare } = splitReferralFee(fee, uplines.length);

  for (let index = 0; index < referrerCommissions.length; index += 1) {
    const amount = referrerCommissions[index];
    const referrerId = uplines[index];

    if (amount > 0 && referrerId) {
      await tx.user.update({
        where: { id: referrerId },
        data: { balance: { increment: amount } },
      });
    }
  }

  await creditSystemWallet(tx, systemShare);
}
