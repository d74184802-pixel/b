import { Response } from "express";
import { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma";
import type { AuthRequest } from "../middleware/auth.middleware";
import {
  adminHistoryQuerySchema,
  buildDateRange,
  parseQuery,
  userHistoryQuerySchema,
  type AdminHistoryQuery,
  type UserHistoryQuery,
} from "../validators/history.validator";

const buildPagination = (page: number, limit: number, total: number) => ({
  page,
  limit,
  total,
  totalPages: total === 0 ? 0 : Math.ceil(total / limit),
});

const buildOrderBy = (
  sortBy: UserHistoryQuery["sortBy"] | AdminHistoryQuery["sortBy"],
  order: UserHistoryQuery["order"]
): Prisma.BetOrderByWithRelationInput => ({
  [sortBy]: order,
});

const formatBet = <T extends { status: string | null; winAmount: number | null }>(
  bet: T
): Omit<T, "status" | "winAmount"> & { status: string; winAmount: number } => ({
  ...bet,
  status: bet.status ?? "PENDING",
  winAmount: bet.winAmount ?? 0,
});

export const getUserBetHistory = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.userId;

    if (!userId) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const parsed = parseQuery(userHistoryQuerySchema, req.query);

    if (!parsed.success) {
      return res.status(400).json({ message: parsed.message });
    }

    const { page, limit, type, status, from, to, sortBy, order } = parsed.data;
    const skip = (page - 1) * limit;

    const createdAtRange = buildDateRange(from, to);

    const where: Prisma.BetWhereInput = {
      game: "FAST_PARITY",
      userId,
      ...(type ? { type } : {}),
      ...(status ? { status } : {}),
      ...(createdAtRange ? { createdAt: createdAtRange } : {}),
    };

    const [bets, total] = await Promise.all([
      prisma.bet.findMany({
        where,
        orderBy: buildOrderBy(sortBy, order),
        skip,
        take: limit,
      }),
      prisma.bet.count({ where }),
    ]);

    return res.json({
      game: "color",
      bets: bets.map(formatBet),
      pagination: buildPagination(page, limit, total),
    });
  } catch {
    return res.status(500).json({ message: "Server Error" });
  }
};

export const getAdminBetHistory = async (req: AuthRequest, res: Response) => {
  try {
    const parsed = parseQuery(adminHistoryQuerySchema, req.query);

    if (!parsed.success) {
      return res.status(400).json({ message: parsed.message });
    }

    const {
      page,
      limit,
      userId,
      phone,
      color,
      number,
      type,
      status,
      roundId,
      from,
      to,
      search,
      sortBy,
      order,
    } = parsed.data;

    const skip = (page - 1) * limit;
    const createdAtRange = buildDateRange(from, to);

    const where: Prisma.BetWhereInput = {
      ...(userId ? { userId } : {}),
      ...(color ? { color: { equals: color, mode: "insensitive" } } : {}),
      ...(number !== undefined ? { number } : {}),
      ...(type ? { type } : {}),
      ...(status ? { status } : {}),
      ...(roundId ? { roundId: { contains: roundId, mode: "insensitive" } } : {}),
      ...(createdAtRange ? { createdAt: createdAtRange } : {}),
    };

    if (phone) {
      where.user = {
        is: {
          phone: { contains: phone, mode: "insensitive" },
        },
      };
    }

    if (search) {
      const searchConditions: Prisma.BetWhereInput[] = [
        { user: { is: { phone: { contains: search, mode: "insensitive" } } } },
        { user: { is: { name: { contains: search, mode: "insensitive" } } } },
        { roundId: { contains: search, mode: "insensitive" } },
      ];

      if (Object.keys(where).length > 0) {
        where.AND = [{ OR: searchConditions }];
      } else {
        where.OR = searchConditions;
      }
    }

    const [bets, total] = await Promise.all([
      prisma.bet.findMany({
        where,
        orderBy: buildOrderBy(sortBy, order),
        skip,
        take: limit,
        include: {
          user: {
            select: {
              id: true,
              name: true,
              phone: true,
            },
          },
        },
      }),
      prisma.bet.count({ where }),
    ]);

    return res.json({
      bets: bets.map(formatBet),
      pagination: buildPagination(page, limit, total),
    });
  } catch {
    return res.status(500).json({ message: "Server Error" });
  }
};
