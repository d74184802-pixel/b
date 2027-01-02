import { randomUUID } from "node:crypto";
import { selectWithdrawalAgent } from "../services/withdrawalAssignment.service";
import { setWalletMovement } from "../services/walletMovement.service";
import { availableReward } from "../services/rewards";
import { Response } from "express";
import { Role } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../config/prisma";
import type { AuthRequest } from "../middleware/auth.middleware";
import {
  WalletOperationError,
} from "../utils/security/wallet";
import { logAudit } from "../services/audit.service";
import {
  getWithdrawalPlayRequirement,
  MIN_PLAY_AMOUNT_FOR_WITHDRAWAL,
} from "../services/referral.service";

const MIN_WITHDRAWAL_AMOUNT = 499;

const transactionsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

type WalletTransactionRecord = {
  id: string;
  type: "deposit" | "withdrawal" | "bet" | "win" | "bonus";
  title: string;
  amount: number;
  status: "completed" | "pending" | "failed";
  createdAt: Date;
  reference: string;
};

function mapBetStatus(status: string): WalletTransactionRecord["status"] {
  if (status === "PENDING") {
    return "pending";
  }

  return "completed";
}

function mapWithdrawalStatus(status: string): WalletTransactionRecord["status"] {
  if (status === "PENDING") {
    return "pending";
  }

  if (status === "REJECTED" || status === "CANCELLED") {
    return "failed";
  }

  return "completed";
}

function mapAddMoneyStatus(status: string): WalletTransactionRecord["status"] {
  if (["PENDING_PAYMENT","PAYMENT_SUBMITTED","UNDER_VERIFICATION"].includes(status)) {
    return "pending";
  }

  if (status === "APPROVED") {
    return "completed";
  }

  return "failed";
}

function buildPagination(page: number, limit: number, total: number) {
  return {
    page,
    limit,
    total,
    totalPages: total === 0 ? 0 : Math.ceil(total / limit),
  };
}

const createWithdrawalSchema = z
  .object({
    amount: z.coerce
      .number()
      .min(MIN_WITHDRAWAL_AMOUNT, `Minimum withdrawal amount is ${MIN_WITHDRAWAL_AMOUNT}`),
    upiId: z.string().trim().min(1, "upiId is required"),
    accountHolderName: z.string().trim().optional(),
    accountNumber: z.string().trim().optional(),
    ifscCode: z.string().trim().optional(),
    bankName: z.string().trim().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.accountNumber && !/^\d{8,18}$/.test(data.accountNumber)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Enter a valid account number (8–18 digits)",
        path: ["accountNumber"],
      });
    }

    if (data.ifscCode && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(data.ifscCode.toUpperCase())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Enter a valid IFSC code",
        path: ["ifscCode"],
      });
    }
  });

export const getWithdrawAgents = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.userId;

    if (!userId) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const [agents, withdrawalRequirements] = await Promise.all([
      prisma.user.findMany({
        where: { role: Role.WITHDRAW_AGENT },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
      getWithdrawalPlayRequirement(userId),
    ]);

    return res.json({ agents, withdrawalRequirements });
  } catch {
    return res.status(500).json({ message: "Server Error" });
  }
};

export const createWithdrawalRequest = async (
  req: AuthRequest,
  res: Response
) => {
  try {
    const userId = req.user?.userId;
    const userRole = req.user?.role;

    if (!userId) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const parsed = createWithdrawalSchema.safeParse(req.body);

    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return res.status(400).json({
        message: issue?.message ?? "Invalid request body",
      });
    }

    const {
      amount,
      upiId,
      accountHolderName,
      accountNumber,
      ifscCode,
      bankName,
    } = parsed.data;

    const requirements = await getWithdrawalPlayRequirement(userId);
    if (!requirements.hasQualifyingRecharge) {
      return res.status(400).json({
        message: `Complete a recharge of at least ₹${requirements.minRechargeAmount} before withdrawing.`,
      });
    }

    if (!requirements.isEligible) {
      return res.status(400).json({
        message: `You must play at least ₹${MIN_PLAY_AMOUNT_FOR_WITHDRAWAL} before withdrawing.`,
      });
    }

    const withdrawal = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id=${userId} FOR UPDATE`;
      if (await tx.withdrawalRequest.count({where:{userId,status:"PENDING"}})) {
        throw new WalletOperationError("You already have a pending withdrawal request");
      }
      const account=await tx.user.findUniqueOrThrow({where:{id:userId},select:{rewardPocket:true,withdrawableWinnings:true}});
      const rewardDebited=Math.max(0,Math.round((amount-account.withdrawableWinnings)*100)/100);
      if(rewardDebited>0 && rewardDebited>await availableReward(tx,userId,account.rewardPocket)) {
        throw new WalletOperationError("Exceeds available winnings and unlocked rewards. Rewards require turnover and 11 AM–7 PM IST.");
      }
      const winningsDebited=Math.round((amount-rewardDebited)*100)/100;
      const movementReference = randomUUID();
      await setWalletMovement(tx, "WITHDRAWAL_RESERVED", movementReference);
      const reserved = await tx.user.updateMany({
        where: { id: userId, withdrawableWinnings: { gte: winningsDebited }, rewardPocket:{gte:rewardDebited}, balance: { gte: amount } },
        data: { withdrawableWinnings: { decrement: winningsDebited }, rewardPocket:{decrement:rewardDebited}, balance: { decrement: amount } },
      });
      if (!reserved.count) throw new WalletOperationError("Amount exceeds available game winnings");
      const debited = await tx.user.findUniqueOrThrow({where:{id:userId},select:{balance:true}});
      const withdrawalAgentId = await selectWithdrawalAgent(tx, userId);
      if (!withdrawalAgentId) {
        throw new WalletOperationError("No withdrawal agent is available. Please try again later.");
      }

      return tx.withdrawalRequest.create({
        data: {
          id: movementReference,
          userId,
          balanceAfter: debited.balance,
          winningsDebited, rewardDebited,
          withdrawalAgentId,
          amount,
          upiId,
          accountHolderName: accountHolderName ?? "",
          accountNumber: accountNumber ?? "",
          ifscCode: ifscCode?.toUpperCase() ?? "",
          bankName: bankName ?? "",
          status: "PENDING",
        },
        include: {
          withdrawalAgent: {
            select: { id: true, name: true },
          },
        },
      });
    });

    await logAudit({
      req,
      userId,
      role: userRole,
      action: "WITHDRAWAL_REQUEST_CREATED",
      resource: withdrawal.id,
      metadata: { amount, withdrawalAgentId: withdrawal.withdrawalAgentId },
    });

    return res.status(201).json({
      message: "Withdrawal request created",
      withdrawal,
    });
  } catch (error) {
    if (error instanceof WalletOperationError) {
      return res.status(400).json({ message: error.message });
    }

    return res.status(500).json({ message: "Server Error" });
  }
};

export const cancelWithdrawalRequest = async (req: AuthRequest, res: Response) => {
  const userId = req.user?.userId;
  if (!userId) return res.status(401).json({ message: "Unauthorized" });
  const id = req.params.id;
  if (typeof id !== "string" || !id) return res.status(400).json({ message: "Invalid request ID" });

  try {
    const wallet = await prisma.$transaction(async (tx) => {
      // Approval and rejection compete for this same pending row.
      const [request] = await tx.withdrawalRequest.updateManyAndReturn({
        where: { id, userId, status: "PENDING", paymentConfirmed: false },
        data: { status: "CANCELLED" },
        select: { amount: true, winningsDebited: true, rewardDebited:true },
      });
      if (!request) return null;

      await setWalletMovement(tx, "WITHDRAWAL_REFUND", id);
      const updated = await tx.user.update({
        where: { id: userId },
        data: {
          balance: { increment: request.amount },
          withdrawableWinnings: { increment: request.winningsDebited },
          rewardPocket: { increment: request.rewardDebited },
        },
        select: { balance: true },
      });
      await tx.auditLog.create({
        data: { userId, action: "WITHDRAWAL_CANCELLED", resource: id, metadata: JSON.stringify(request) },
      });
      return updated;
    });
    if (!wallet) return res.status(409).json({ message: "This withdrawal is no longer pending." });
    return res.json(wallet);
  } catch {
    return res.status(500).json({ message: "Unable to cancel withdrawal. Check Records and try again." });
  }
};

export const getWithdrawalHistory = async (req: AuthRequest, res: Response) => {
  const userId = req.user?.userId;
  if (!userId) return res.status(401).json({ message: "Unauthorized" });
  try {
    const records = await prisma.withdrawalRequest.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: { id: true, amount: true, status: true, paymentConfirmed: true, upiId: true, rejectionReason: true, createdAt: true, withdrawalAgent: { select: { name: true } } },
    });
    return res.json(records.map(({ withdrawalAgent, ...record }) => ({ ...record, agentName: withdrawalAgent?.name ?? null })));
  } catch {
    return res.status(500).json({ message: "Unable to load withdrawal records" });
  }
};

export const getWalletTransactions = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.userId;

    if (!userId) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const parsed = transactionsQuerySchema.safeParse(req.query);

    if (!parsed.success) {
      return res.status(400).json({ message: "Invalid query parameters" });
    }

    const { page, limit } = parsed.data;
    const fetchLimit = page * limit;

    const [claims, bets, withdrawals, transfers, addMoneyRequests] = await Promise.all([
      prisma.lifafaClaim.findMany({where:{userId},orderBy:{createdAt:"desc"},take:fetchLimit}),
      prisma.bet.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        take: fetchLimit,
      }),
      prisma.withdrawalRequest.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        take: fetchLimit,
      }),
      prisma.transfer.findMany({
        where: {
          OR: [{ fromUserId: userId }, { toUserId: userId }],
        },
        orderBy: { createdAt: "desc" },
        take: fetchLimit,
        include: {
          fromUser: { select: { name: true } },
          toUser: { select: { name: true } },
        },
      }),
      prisma.addMoneyRequest.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        take: fetchLimit,
        include: {
          agent: { select: { name: true } },
        },
      }),
    ]);

    const records: WalletTransactionRecord[] = [];

    for (const claim of claims) {
      records.push({
        id: "lifafa_" + claim.lifafaId,
        type: "bonus",
        title: "Lifafa claimed",
        amount: claim.amount,
        status: "completed",
        createdAt: claim.createdAt,
        reference: claim.lifafaId,
      });
    }

    for (const request of addMoneyRequests) {
      records.push({
        id: `add_${request.id}`,
        type: "deposit",
        title: `Add money via ${request.agent.name}`,
        amount: request.amount,
        status: mapAddMoneyStatus(request.status),
        createdAt: request.createdAt,
        reference: request.transactionId ?? request.id,
      });
    }

    for (const bet of bets) {
      const betTitle =
        bet.type === "COLOR" && bet.color
          ? `${bet.color.charAt(0)}${bet.color.slice(1).toLowerCase()} bet placed`
          : bet.number !== null && bet.number !== undefined
            ? `Number ${bet.number} bet placed`
            : "Bet placed";

      records.push({
        id: `bet_${bet.id}`,
        type: "bet",
        title: betTitle,
        amount: -bet.amount,
        status: mapBetStatus(bet.status),
        createdAt: bet.createdAt,
        reference: bet.roundId,
      });

      if (bet.status === "WON" && bet.winAmount > 0) {
        records.push({
          id: `win_${bet.id}`,
          type: "win",
          title: `${bet.roundId} payout`,
          amount: bet.winAmount,
          status: "completed",
          createdAt: bet.createdAt,
          reference: bet.roundId,
        });
      }
    }

    for (const withdrawal of withdrawals) {
      records.push({
        id: `wdr_${withdrawal.id}`,
        type: "withdrawal",
        title: withdrawal.status === "CANCELLED" ? "Withdrawal cancelled" : "Withdrawal request",
        amount: -withdrawal.amount,
        status: mapWithdrawalStatus(withdrawal.status),
        createdAt: withdrawal.createdAt,
        reference: withdrawal.id.slice(-8).toUpperCase(),
      });

      if (withdrawal.status === "REJECTED" || withdrawal.status === "CANCELLED") {
        records.push({
          id: `wdr_refund_${withdrawal.id}`,
          type: "bonus",
          title: "Withdrawal refund",
          amount: withdrawal.amount,
          status: "completed",
          createdAt: withdrawal.createdAt,
          reference: withdrawal.id.slice(-8).toUpperCase(),
        });
      }
    }

    for (const transfer of transfers) {
      const isIncoming = transfer.toUserId === userId;

      records.push({
        id: `trf_${transfer.id}_${isIncoming ? "in" : "out"}`,
        type: isIncoming ? "deposit" : "withdrawal",
        title: isIncoming
          ? `Received from ${transfer.fromUser.name}`
          : `Sent to ${transfer.toUser.name}`,
        amount: isIncoming ? transfer.amount : -transfer.amount,
        status: "completed",
        createdAt: transfer.createdAt,
        reference: transfer.id.slice(-8).toUpperCase(),
      });
    }

    records.sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime());

    const total = records.length;
    const skip = (page - 1) * limit;
    const paginated = records.slice(skip, skip + limit).map((record) => ({
      ...record,
      createdAt: record.createdAt.toISOString(),
    }));

    return res.json({
      transactions: paginated,
      pagination: buildPagination(page, limit, total),
    });
  } catch {
    return res.status(500).json({ message: "Server Error" });
  }
};
