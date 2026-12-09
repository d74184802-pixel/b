import { randomUUID } from "node:crypto";
import { setWalletMovement } from "../services/walletMovement.service";
import { Response } from "express";
import { Role } from "@prisma/client";
import { prisma } from "../config/prisma";
import type { AuthRequest } from "../middleware/auth.middleware";
import { parsePublicUserId } from "../utils/publicUserId";
import {
  assertTransferAllowed,
  canRolePerformTransfers,
  getAllowedRolePairsForPerformer,
  getTransferRules,
  TransferForbiddenError,
} from "../services/transfer.service";
import {
  createTransferSchema,
  transferHistoryQuerySchema,
} from "../validators/transfer.validator";

const buildPagination = (page: number, limit: number, total: number) => ({
  page,
  limit,
  total,
  totalPages: total === 0 ? 0 : Math.ceil(total / limit),
});

export const getTransferAccess = async (req: AuthRequest, res: Response) => {
  try {
    const performerRole = req.user?.role as Role | undefined;

    if (!performerRole) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const [canTransfer, allowedPairs, rules] = await Promise.all([
      canRolePerformTransfers(performerRole),
      getAllowedRolePairsForPerformer(performerRole),
      getTransferRules(),
    ]);

    const performerRules = rules.filter(
      (rule) => rule.performerRole === performerRole
    );

    return res.json({
      canTransfer,
      performerRole,
      allowedPairs,
      rules: performerRules,
    });
  } catch {
    return res.status(500).json({ message: "Server Error" });
  }
};

export const lookupTransferRecipient = async (req: AuthRequest, res: Response) => {
  try {
    const performerId = req.user?.userId;
    const performerRole = req.user?.role as Role | undefined;
    const toUserId = typeof req.params.userId === "string" ? req.params.userId.trim() : "";

    if (!performerId || !performerRole) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    if (!toUserId) {
      return res.status(400).json({ message: "Recipient user ID is required" });
    }

    const canTransfer = await canRolePerformTransfers(performerRole);

    if (!canTransfer) {
      return res.status(403).json({
        message: "Your role is not allowed to perform transfers",
      });
    }

    const fromUser = await prisma.user.findUnique({
      where: { id: performerId },
      select: { id: true, name: true, phone: true, role: true, balance: true },
    });

    if (!fromUser) {
      return res.status(404).json({ message: "Your account was not found" });
    }

    const isNumericId = /^\d+$/.test(toUserId);
    const publicId = isNumericId ? parsePublicUserId(toUserId) : null;
    if (isNumericId && publicId === null) {
      return res.status(404).json({ message: "Recipient not found" });
    }
    const toUser = await prisma.user.findUnique({
      where: publicId === null ? { id: toUserId } : { publicId },
      select: { id: true, publicId: true, name: true, phone: true, role: true, balance: true },
    });

    if (!toUser) {
      return res.status(404).json({ message: "Recipient not found" });
    }

    if (toUser.id === fromUser.id) {
      return res.status(400).json({ message: "Cannot transfer to your own account" });
    }

    try {
      await assertTransferAllowed(performerRole, fromUser, toUser);
    } catch (error) {
      if (error instanceof TransferForbiddenError) {
        return res.status(403).json({ message: error.message });
      }

      throw error;
    }

    return res.json({ user: toUser });
  } catch {
    return res.status(500).json({ message: "Server Error" });
  }
};

export const createTransfer = async (req: AuthRequest, res: Response) => {
  try {
    const performerId = req.user?.userId;
    const performerRole = req.user?.role as Role | undefined;

    if (!performerId || !performerRole) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const canTransfer = await canRolePerformTransfers(performerRole);

    if (!canTransfer) {
      return res.status(403).json({
        message: "Your role is not allowed to perform transfers",
      });
    }

    const parsed = createTransferSchema.safeParse(req.body);

    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return res.status(400).json({
        message: issue?.message ?? "Invalid request body",
      });
    }

    const { fromUserId, toUserId, amount, note } = parsed.data;

    if (fromUserId !== performerId) {
      return res.status(403).json({
        message: "Transfers must be sent from your own account",
      });
    }

    const [fromUser, toUser] = await Promise.all([
      prisma.user.findUnique({ where: { id: fromUserId } }),
      prisma.user.findUnique({ where: { id: toUserId } }),
    ]);

    if (!fromUser) {
      return res.status(404).json({ message: "Sender not found" });
    }

    if (!toUser) {
      return res.status(404).json({ message: "Recipient not found" });
    }

    try {
      await assertTransferAllowed(performerRole, fromUser, toUser);
    } catch (error) {
      if (error instanceof TransferForbiddenError) {
        return res.status(403).json({ message: error.message });
      }

      throw error;
    }

    if (fromUser.balance < amount) {
      return res.status(400).json({ message: "Insufficient balance" });
    }

    const transfer = await prisma.$transaction(async (tx) => {
      const movementReference = randomUUID();
      await setWalletMovement(tx, "TRANSFER", movementReference);
      const [updatedFrom, updatedTo] = await Promise.all([
        tx.user.update({
          where: { id: fromUserId },
          data: { balance: { decrement: amount } },
          select: { id: true, name: true, phone: true, role: true, balance: true },
        }),
        tx.user.update({
          where: { id: toUserId },
          data: { balance: { increment: amount } },
          select: { id: true, name: true, phone: true, role: true, balance: true },
        }),
      ]);

      const record = await tx.transfer.create({
        data: {
          id: movementReference,
          fromUserId,
          toUserId,
          amount,
          note,
          performedById: performerId,
        },
        include: {
          fromUser: {
            select: { id: true, name: true, phone: true, role: true },
          },
          toUser: {
            select: { id: true, name: true, phone: true, role: true },
          },
          performedBy: {
            select: { id: true, name: true, phone: true, role: true },
          },
        },
      });

      return { record, updatedFrom, updatedTo };
    });

    return res.status(201).json({
      message: "Transfer successful",
      transfer: transfer.record,
      fromUser: transfer.updatedFrom,
      toUser: transfer.updatedTo,
    });
  } catch {
    return res.status(500).json({ message: "Server Error" });
  }
};

export const getTransferHistory = async (req: AuthRequest, res: Response) => {
  try {
    const performerId = req.user?.userId;
    const performerRole = req.user?.role as Role | undefined;

    if (!performerId || !performerRole) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const canTransfer = await canRolePerformTransfers(performerRole);

    if (!canTransfer) {
      return res.status(403).json({
        message: "Your role is not allowed to view transfers",
      });
    }

    const parsed = transferHistoryQuerySchema.safeParse(req.query);

    if (!parsed.success) {
      return res.status(400).json({ message: "Invalid query parameters" });
    }

    const { page, limit } = parsed.data;
    const skip = (page - 1) * limit;

    const where =
      performerRole === Role.ADMIN
        ? {}
        : { performedById: performerId };

    const [transfers, total] = await Promise.all([
      prisma.transfer.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
        include: {
          fromUser: {
            select: { id: true, name: true, phone: true, role: true },
          },
          toUser: {
            select: { id: true, name: true, phone: true, role: true },
          },
          performedBy: {
            select: { id: true, name: true, phone: true, role: true },
          },
        },
      }),
      prisma.transfer.count({ where }),
    ]);

    return res.json({
      transfers,
      pagination: buildPagination(page, limit, total),
    });
  } catch {
    return res.status(500).json({ message: "Server Error" });
  }
};

export const getTransferableUsers = async (req: AuthRequest, res: Response) => {
  try {
    const performerRole = req.user?.role as Role | undefined;

    if (!performerRole) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const allowedPairs = await getAllowedRolePairsForPerformer(performerRole);

    if (allowedPairs.length === 0) {
      return res.json({
        users: [],
        allowedPairs,
      });
    }

    const fromRoles = [...new Set(allowedPairs.map((pair) => pair.fromRole))];
    const toRoles = [...new Set(allowedPairs.map((pair) => pair.toRole))];
    const eligibleRoles = [...new Set([...fromRoles, ...toRoles])];

    const users = await prisma.user.findMany({
      where: {
        role: { in: eligibleRoles },
      },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        phone: true,
        role: true,
        balance: true,
      },
    });

    return res.json({
      users,
      allowedPairs,
    });
  } catch {
    return res.status(500).json({ message: "Server Error" });
  }
};
