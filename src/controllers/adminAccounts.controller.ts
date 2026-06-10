import { Response } from "express";
import { Prisma, Role } from "@prisma/client";
import { prisma } from "../config/prisma";
import type { AuthRequest } from "../middleware/auth.middleware";
import {
  adminUserBetsQuerySchema,
  adminUsersQuerySchema,
  adminWithdrawalsQuerySchema,
} from "../validators/adminAccounts.validator";

const buildPagination = (page: number, limit: number, total: number) => ({
  page,
  limit,
  total,
  totalPages: total === 0 ? 0 : Math.ceil(total / limit),
});

const safeUserSelect = {
  id: true,
  name: true,
  email: true,
  phone: true,
  balance: true,
  role: true,
  referralCode: true,
  referralCodeActive: true,
  createdAt: true,
} satisfies Prisma.UserSelect;

const formatBet = <T extends { status: string | null; winAmount: number | null }>(
  bet: T
): Omit<T, "status" | "winAmount"> & { status: string; winAmount: number } => ({
  ...bet,
  status: bet.status ?? "PENDING",
  winAmount: bet.winAmount ?? 0,
});

const withdrawalInclude = {
  user: { select: safeUserSelect },
  withdrawalAgent: { select: safeUserSelect },
} satisfies Prisma.WithdrawalRequestInclude;

export const getAllUsers = async (_req: AuthRequest, res: Response) => {
  try {
    const parsed = adminUsersQuerySchema.safeParse(_req.query);

    if (!parsed.success) {
      return res.status(400).json({ message: "Invalid query parameters" });
    }

    const { page, limit, role, search } = parsed.data;
    const skip = (page - 1) * limit;

    const where: Prisma.UserWhereInput = {
      ...(role ? { role } : {}),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: "insensitive" } },
              { phone: { contains: search, mode: "insensitive" } },
            ],
          }
        : {}),
    };

    const [users, total] = await Promise.all([
      prisma.user.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: "desc" },
        select: {
          ...safeUserSelect,
          _count: {
            select: {
              bets: true,
              withdrawalRequests: true,
              assignedWithdrawals: true,
              referrals: true,
            },
          },
        },
      }),
      prisma.user.count({ where }),
    ]);

    return res.json({
      users: users.map((user) => ({
        ...user,
        availableBalance: user.balance,
        stats: user._count,
      })),
      pagination: buildPagination(page, limit, total),
    });
  } catch {
    return res.status(500).json({ message: "Server Error" });
  }
};

export const getUserAccountDetails = async (req: AuthRequest, res: Response) => {
  try {
    const userId = typeof req.params.id === "string" ? req.params.id : null;

    if (!userId) {
      return res.status(400).json({ message: "Invalid user id" });
    }

    const betsParsed = adminUserBetsQuerySchema.safeParse(req.query);

    if (!betsParsed.success) {
      return res.status(400).json({ message: "Invalid query parameters" });
    }

    const { page, limit } = betsParsed.data;
    const skip = (page - 1) * limit;

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        ...safeUserSelect,
        _count: {
          select: {
            bets: true,
            withdrawalRequests: true,
            assignedWithdrawals: true,
            transfersSent: true,
            transfersReceived: true,
            referrals: true,
          },
        },
      },
    });

    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    const [bets, betsTotal, withdrawalRequests, assignedWithdrawals] =
      await Promise.all([
        prisma.bet.findMany({
          where: { userId },
          orderBy: { createdAt: "desc" },
          skip,
          take: limit,
        }),
        prisma.bet.count({ where: { userId } }),
        prisma.withdrawalRequest.findMany({
          where: { userId },
          orderBy: { createdAt: "desc" },
          include: withdrawalInclude,
        }),
        user.role === Role.WITHDRAW_AGENT
          ? prisma.withdrawalRequest.findMany({
              where: { withdrawalAgentId: userId },
              orderBy: { createdAt: "desc" },
              include: withdrawalInclude,
            })
          : Promise.resolve([]),
      ]);

    return res.json({
      user: {
        ...user,
        availableBalance: user.balance,
        stats: user._count,
      },
      bets: bets.map(formatBet),
      betsPagination: buildPagination(page, limit, betsTotal),
      withdrawalRequests,
      assignedWithdrawals:
        user.role === Role.WITHDRAW_AGENT ? assignedWithdrawals : undefined,
    });
  } catch {
    return res.status(500).json({ message: "Server Error" });
  }
};

export const getAllWithdrawalRequests = async (
  req: AuthRequest,
  res: Response
) => {
  try {
    const parsed = adminWithdrawalsQuerySchema.safeParse(req.query);

    if (!parsed.success) {
      return res.status(400).json({ message: "Invalid query parameters" });
    }

    const { page, limit, status, userId, withdrawalAgentId } = parsed.data;
    const skip = (page - 1) * limit;

    const where: Prisma.WithdrawalRequestWhereInput = {
      ...(status ? { status } : {}),
      ...(userId ? { userId } : {}),
      ...(withdrawalAgentId ? { withdrawalAgentId } : {}),
    };

    const [withdrawals, total] = await Promise.all([
      prisma.withdrawalRequest.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
        include: withdrawalInclude,
      }),
      prisma.withdrawalRequest.count({ where }),
    ]);

    return res.json({
      withdrawals: withdrawals.map((item) => ({
        ...item,
        requestedBy: item.user,
        assignedTo: item.withdrawalAgent,
      })),
      pagination: buildPagination(page, limit, total),
    });
  } catch {
    return res.status(500).json({ message: "Server Error" });
  }
};
