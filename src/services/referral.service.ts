import { Role } from "@prisma/client";
import { prisma } from "../config/prisma";
import {
  getReferralEarningsSummary,
  REFERRAL_COMMISSION_PLAN,
} from "./referralCommission.service";

const REFERRAL_CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const MIN_PLAY_AMOUNT_FOR_WITHDRAWAL = 100;

export const generateUniqueReferralCode = async (): Promise<string> => {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    let code = "";

    for (let i = 0; i < 8; i += 1) {
      code += REFERRAL_CODE_CHARS.charAt(
        Math.floor(Math.random() * REFERRAL_CODE_CHARS.length)
      );
    }

    const existing = await prisma.user.findUnique({
      where: { referralCode: code },
      select: { id: true },
    });

    if (!existing) {
      return code;
    }
  }

  throw new Error("Failed to generate referral code");
};

export const resolveReferrer = async (referralCode: string | undefined) => {
  if (!referralCode?.trim()) {
    return null;
  }

  const normalized = referralCode.trim().toUpperCase();

  const referrer = await prisma.user.findUnique({
    where: { referralCode: normalized },
    select: { id: true, role: true },
  });

  if (!referrer) {
    throw new Error("INVALID_REFERRAL_CODE");
  }

  if (referrer.role !== Role.USER && referrer.role !== Role.Agent) {
    throw new Error("INVALID_REFERRAL_CODE");
  }

  return referrer.id;
};

const REFERRAL_INVITER_ROLES = new Set<Role>([Role.USER, Role.Agent]);

export const canUserInviteViaReferral = (role: Role) => REFERRAL_INVITER_ROLES.has(role);

export const getUserTotalPlayedAmount = async (userId: string): Promise<number> => {
  const [colorBets, aviatorBets] = await Promise.all([
    prisma.bet.aggregate({
      where: { userId },
      _sum: { amount: true },
    }),
    prisma.aviatorBet.aggregate({
      where: { userId },
      _sum: { amount: true },
    }),
  ]);

  return (colorBets._sum.amount ?? 0) + (aviatorBets._sum.amount ?? 0);
};

export const hasMetWithdrawalPlayRequirement = async (
  userId: string
): Promise<boolean> => {
  const totalPlayed = await getUserTotalPlayedAmount(userId);
  return totalPlayed >= MIN_PLAY_AMOUNT_FOR_WITHDRAWAL;
};

export const getWithdrawalPlayRequirement = async (userId: string) => {
  const totalPlayed = await getUserTotalPlayedAmount(userId);

  return {
    minPlayAmount: MIN_PLAY_AMOUNT_FOR_WITHDRAWAL,
    totalPlayed,
    isEligible: totalPlayed >= MIN_PLAY_AMOUNT_FOR_WITHDRAWAL,
  };
};

export const getReferralStatus = async (userId: string) => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      referralCode: true,
      role: true,
      referredBy: {
        select: { id: true, name: true, referralCode: true },
      },
      _count: {
        select: { referrals: true },
      },
    },
  });

  if (!user) {
    return null;
  }

  const earnings = await getReferralEarningsSummary(userId);
  const canInviteOthers = canUserInviteViaReferral(user.role);
  const referredUserCount = user._count.referrals;

  return {
    referralCode: user.referralCode,
    referralCodeActive: canInviteOthers,
    invitedCount: referredUserCount,
    referredUserCount,
    referredBy: user.referredBy,
    canInviteOthers,
    commissionPlan: REFERRAL_COMMISSION_PLAN,
    earnings,
  };
};
