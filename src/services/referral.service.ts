import { setWalletMovement } from "./walletMovement.service";
import { Prisma, Role } from "@prisma/client";
import { availableReward, related, settings } from "./rewards";
import { prisma } from "../config/prisma";
import {
  getReferralEarningsSummary,
  REFERRAL_COMMISSION_PLAN,
} from "./referralCommission.service";

const REFERRAL_CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const MIN_PLAY_AMOUNT_FOR_WITHDRAWAL = 100;
export const REFERRAL_SIGNUP_BONUS = 20;
export const REFERRAL_REFERRER_BONUS = 150;

export const REFERRAL_SIGNUP_PLAN = {
  signupBonus: REFERRAL_SIGNUP_BONUS,
  description:
    `New users who sign up with a valid referral code receive ₹${REFERRAL_SIGNUP_BONUS} in their wallet.`,
} as const;

export const REFERRAL_REFERRER_PLAN = {
  referrerBonus: REFERRAL_REFERRER_BONUS,
  description:
    `Referrers receive ₹${REFERRAL_REFERRER_BONUS} when a user who registered with their referral code completes their first confirmed deposit.`,
} as const;

export const getSignupBalanceForReferral = (
  referredById: string | null
): number => (referredById ? REFERRAL_SIGNUP_BONUS : 0);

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

export const resolveReferrer = async (referralCode: string) => {
  if (!referralCode.trim()) {
    throw new Error("INVALID_REFERRAL_CODE");
  }

  const normalized = referralCode.trim().toUpperCase();

  const referrer = await prisma.user.findUnique({
    where: { referralCode: normalized },
    select: { id: true, role: true },
  });

  if (!referrer) {
    throw new Error("INVALID_REFERRAL_CODE");
  }

  if (referrer.role === Role.ADMIN) {
    throw new Error("INVALID_REFERRAL_CODE");
  }

  return referrer.id;
};

export const canUserInviteViaReferral = (role: Role) => role !== Role.ADMIN;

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

const MIN_WITHDRAWAL_RECHARGE = 250;

export const getWithdrawalPlayRequirement = async (userId: string) => {
  const [totalPlayed, recharge, user] = await Promise.all([
    getUserTotalPlayedAmount(userId),
    prisma.addMoneyRequest.findFirst({
      where: { userId, status: "APPROVED", amount: { gte: MIN_WITHDRAWAL_RECHARGE } },
      select: { id: true },
    }),
    prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { withdrawableWinnings: true, rewardPocket:true } }),
  ]);

  return {
    withdrawableWinnings: user.withdrawableWinnings + await availableReward(prisma,userId,user.rewardPocket),
    minRechargeAmount: MIN_WITHDRAWAL_RECHARGE,
    hasQualifyingRecharge: Boolean(recharge),
    minPlayAmount: MIN_PLAY_AMOUNT_FOR_WITHDRAWAL,
    totalPlayed,
    isEligible: Boolean(recharge) && totalPlayed >= MIN_PLAY_AMOUNT_FOR_WITHDRAWAL,
  };
};

export const getReferralStatus = async (userId: string) => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      referralCode: true,
      role: true,
      referredById: true,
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

  const canInviteOthers = canUserInviteViaReferral(user.role);
  const referredUserCount = user._count.referrals;
  const [earnings,plan] = await Promise.all([getReferralEarningsSummary(userId),settings(prisma)]);
  const bonus=plan.referral.enabled?plan.referral.amount:0;

  return {
    referralCode: user.referralCode,
    referralCodeActive: canInviteOthers,
    invitedCount: referredUserCount,
    referredUserCount,
    referredBy: user.referredBy,
    canInviteOthers,
    signupBonus: REFERRAL_SIGNUP_BONUS,
    signupPlan: REFERRAL_SIGNUP_PLAN,
    receivedSignupBonus: user.referredById ? REFERRAL_SIGNUP_BONUS : 0,
    referrerBonus: bonus,
    referrerPlan: {referrerBonus:bonus,description:bonus?"Earn ₹"+bonus+" after a qualifying first deposit.":"Referral bonus paused."},
    commissionPlan: REFERRAL_COMMISSION_PLAN,
    earnings,
  };
};

export async function payFirstDepositReferral(
  tx: Prisma.TransactionClient,
  inviteeId: string,
  referrerId: string | null,
  depositId: string
) {
  if (!referrerId) return;
  const claim = await tx.user.updateMany({
    where: { id: inviteeId, referredById: referrerId, referralRewardPending: true },
    data: { referralRewardPending: false },
  });
  if (!claim.count) return;
  const {referral}=await settings(tx);
  if(!referral.enabled || await related(tx,inviteeId,referrerId)) {
    await tx.auditLog.create({data:{userId:referrerId,action:"REFERRAL_REWARD_BLOCKED",resource:depositId}});
    return;
  }
  await setWalletMovement(tx, "FIRST_DEPOSIT_REFERRAL_REWARD", depositId);
  await tx.user.update({
    where: { id: referrerId },
    data: { balance: { increment: referral.amount } },
  });
  await tx.auditLog.create({
    data: {
      userId: referrerId,
      action: "FIRST_DEPOSIT_REFERRAL_REWARD",
      resource: depositId,
      metadata: JSON.stringify({ inviteeId, amount: referral.amount }),
    },
  });
}
