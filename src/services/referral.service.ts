import { Role } from "@prisma/client";
import { prisma } from "../config/prisma";
import {
  getReferralEarningsSummary,
  REFERRAL_COMMISSION_PLAN,
} from "./referralCommission.service";

const REFERRAL_CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const REFERRAL_ACTIVATION_BALANCE = 100;
const REFERRAL_ACTIVATION_BET_AMOUNT = 100;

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
    select: { id: true, referralCodeActive: true, role: true },
  });

  if (!referrer) {
    throw new Error("INVALID_REFERRAL_CODE");
  }

  if (!referrer.referralCodeActive) {
    throw new Error("INACTIVE_REFERRAL_CODE");
  }

  if (referrer.role !== Role.USER) {
    throw new Error("INVALID_REFERRAL_CODE");
  }

  return referrer.id;
};

type ActivationTrigger = {
  betAmount?: number;
  qualifyingBetCountBefore?: number;
};

export const checkAndActivateReferralCode = async (
  userId: string,
  trigger?: ActivationTrigger
) => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      role: true,
      balance: true,
      referralCodeActive: true,
    },
  });

  if (!user || user.role !== Role.USER || user.referralCodeActive) {
    return user;
  }

  const balanceEligible = user.balance >= REFERRAL_ACTIVATION_BALANCE;

  const betEligible =
    trigger?.betAmount !== undefined &&
    trigger.betAmount > REFERRAL_ACTIVATION_BET_AMOUNT &&
    (trigger.qualifyingBetCountBefore ?? 0) === 0;

  if (!balanceEligible && !betEligible) {
    return user;
  }

  return prisma.user.update({
    where: { id: userId },
    data: { referralCodeActive: true },
    select: {
      id: true,
      referralCode: true,
      referralCodeActive: true,
      balance: true,
      role: true,
    },
  });
};

export const getReferralStatus = async (userId: string) => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      referralCode: true,
      referralCodeActive: true,
      balance: true,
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

  const qualifyingBetCount = await prisma.bet.count({
    where: { userId, amount: { gt: REFERRAL_ACTIVATION_BET_AMOUNT } },
  });

  const earnings = await getReferralEarningsSummary(userId);

  return {
    referralCode: user.referralCode,
    referralCodeActive: user.referralCodeActive,
    invitedCount: user._count.referrals,
    referredBy: user.referredBy,
    activationRequirements: {
      minBalance: REFERRAL_ACTIVATION_BALANCE,
      minBetAmount: REFERRAL_ACTIVATION_BET_AMOUNT,
      currentBalance: user.balance,
      hasQualifyingBet: qualifyingBetCount > 0,
    },
    canInviteOthers: user.referralCodeActive,
    commissionPlan: REFERRAL_COMMISSION_PLAN,
    earnings,
  };
};
