import { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma";

export const PLATFORM_FEE_RATE = 0.1;

const LEVEL_COMMISSION_RATES = [0.3, 0.2, 0.1] as const;
const SYSTEM_WALLET_ID = "house-wallet";
const DEFAULT_SYSTEM_BALANCE = 5000;

type DbClient = Prisma.TransactionClient | typeof prisma;

type ReferralCommissionCreateData = {
  betId: string;
  referrerId: string;
  referredUserId: string;
  level: number;
  betAmount: number;
  feeAmount: number;
  commission: number;
};

/** Typed access when IDE Prisma client is stale — run `npm run db:generate` after schema changes. */
type ReferralCommissionDelegate = {
  create(args: { data: ReferralCommissionCreateData }): Promise<unknown>;
  aggregate(args: {
    where: { referrerId: string };
    _sum: { commission: true };
    _count: true;
  }): Promise<{ _sum: { commission: number | null }; _count: number }>;
  groupBy(args: {
    by: ["level"];
    where: { referrerId: string };
    _sum: { commission: true };
    _count: true;
  }): Promise<
    Array<{ level: number; _sum: { commission: number | null }; _count: number }>
  >;
};

const referralCommission = (client: DbClient): ReferralCommissionDelegate =>
  (client as unknown as { referralCommission: ReferralCommissionDelegate })
    .referralCommission;

const roundMoney = (value: number) => Math.round(value * 100) / 100;

export function calculatePlatformFee(betAmount: number): number {
  if (betAmount <= 0) {
    return 0;
  }

  return roundMoney(betAmount * PLATFORM_FEE_RATE);
}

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

const ensureSystemWalletInTx = async (tx: Prisma.TransactionClient) => {
  return (
    (await tx.systemWallet.findFirst({ orderBy: { updatedAt: "desc" } })) ??
    (await tx.systemWallet.create({
      data: { id: SYSTEM_WALLET_ID, balance: DEFAULT_SYSTEM_BALANCE },
    }))
  );
};

export async function creditSystemWallet(
  tx: Prisma.TransactionClient,
  amount: number
): Promise<void> {
  if (amount <= 0) {
    return;
  }

  const wallet = await ensureSystemWalletInTx(tx);

  await tx.systemWallet.update({
    where: { id: wallet.id },
    data: { balance: { increment: amount } },
  });
}

export async function debitSystemWallet(
  tx: Prisma.TransactionClient,
  amount: number
): Promise<void> {
  if (amount <= 0) {
    return;
  }

  const wallet = await ensureSystemWalletInTx(tx);

  const result = await tx.systemWallet.updateMany({
    where: {
      id: wallet.id,
      balance: { gte: amount },
    },
    data: { balance: { decrement: amount } },
  });

  if (result.count === 0) {
    throw new Error("Insufficient system wallet balance");
  }
}

/** Positive = credit house, negative = debit house. */
export async function adjustSystemWallet(
  tx: Prisma.TransactionClient,
  delta: number
): Promise<void> {
  const rounded = roundMoney(delta);

  if (rounded > 0) {
    await creditSystemWallet(tx, rounded);
  } else if (rounded < 0) {
    await debitSystemWallet(tx, -rounded);
  }
}

/** Distribute 10% platform fee to up to 3 uplines; remainder to system wallet. */
export async function distributeReferralCommission(
  tx: Prisma.TransactionClient,
  bet: { id: string; userId: string; amount: number }
): Promise<void> {
  const { id: betId, userId, amount: betAmount } = bet;

  if (betAmount <= 0) {
    return;
  }

  const fee = calculatePlatformFee(betAmount);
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

      await referralCommission(tx).create({
        data: {
          betId,
          referrerId,
          referredUserId: userId,
          level: index + 1,
          betAmount,
          feeAmount: fee,
          commission: amount,
        },
      });
    }
  }

  await creditSystemWallet(tx, systemShare);
}

export const REFERRAL_COMMISSION_PLAN = {
  platformFeePercent: 10,
  levels: [
    { level: 1, feeSharePercent: 30, description: "Direct referral (your invite)" },
    { level: 2, feeSharePercent: 20, description: "Their referral's bets" },
    { level: 3, feeSharePercent: 10, description: "Third level in your chain" },
  ],
} as const;

export async function getReferralEarningsSummary(referrerId: string) {
  const rc = referralCommission(prisma);
  const [totalAgg, byLevel] = await Promise.all([
    rc.aggregate({
      where: { referrerId },
      _sum: { commission: true },
      _count: true,
    }),
    rc.groupBy({
      by: ["level"],
      where: { referrerId },
      _sum: { commission: true },
      _count: true,
    }),
  ]);

  const earningsByLevel = { level1: 0, level2: 0, level3: 0 };
  const countsByLevel = { level1: 0, level2: 0, level3: 0 };

  for (const row of byLevel) {
    const amount = roundMoney(row._sum.commission ?? 0);
    const count = row._count;

    if (row.level === 1) {
      earningsByLevel.level1 = amount;
      countsByLevel.level1 = count;
    } else if (row.level === 2) {
      earningsByLevel.level2 = amount;
      countsByLevel.level2 = count;
    } else if (row.level === 3) {
      earningsByLevel.level3 = amount;
      countsByLevel.level3 = count;
    }
  }

  return {
    totalEarned: roundMoney(totalAgg._sum.commission ?? 0),
    commissionCount: totalAgg._count,
    earningsByLevel,
    countsByLevel,
  };
}
