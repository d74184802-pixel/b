import { setWalletMovement } from "../services/walletMovement.service";
import { payAgentCommission, InsufficientCommissionFunds } from "../services/agentCommission.service";
import { Response, NextFunction } from "express";
import { Role } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../config/prisma";
import type { AuthRequest } from "../middleware/auth.middleware";
const rejectWithdrawalSchema = z.object({
  reason: z.string().min(1, "Rejection reason is required"),
});

const TERMINAL_STATUSES = new Set(["APPROVED", "REJECTED", "CANCELLED"]);

const getRequestId = (value: string | string[] | undefined): string | null => {
  if (typeof value === "string" && value.length > 0) {
    return value;
  }

  return null;
};

export const withdrawAgentMiddleware = (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  if (req.user?.role !== Role.WITHDRAW_AGENT) {
    return res.status(403).json({ message: "Withdrawal agent only" });
  }

  next();
};

const getAssignedRequest = async (requestId: string, agentId: string) => {
  return prisma.withdrawalRequest.findFirst({
    where: {
      id: requestId,
      withdrawalAgentId: agentId,
    },
    include: {
      user: {
        select: { id: true, name: true, phone: true, balance: true },
      },
    },
  });
};

export const getAssignedWithdrawals = async (
  req: AuthRequest,
  res: Response
) => {
  try {
    const agentId = req.user?.userId;

    if (!agentId) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const requests = await prisma.withdrawalRequest.findMany({
      where: { withdrawalAgentId: agentId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      include: {
        user: {
          select: { id: true, name: true, phone: true },
        },
      },
    });

    return res.json({ requests });
  } catch {
    return res.status(500).json({ message: "Server Error" });
  }
};

export const approveWithdrawalRequest = async (
  req: AuthRequest,
  res: Response
) => {
  try {
    const agentId = req.user?.userId;
    const requestId = getRequestId(req.params.id);

    if (!agentId) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    if (!requestId) {
      return res.status(400).json({ message: "Invalid request id" });
    }

    const request = await getAssignedRequest(requestId, agentId);

    if (!request) {
      return res.status(404).json({ message: "Withdrawal request not found" });
    }

    if (TERMINAL_STATUSES.has(request.status)) {
      return res.status(400).json({
        message: `Request already ${request.status.toLowerCase()}`,
      });
    }

    const updated = await prisma.$transaction(async (tx) => {
      // Wait for the queue head, never skip a locked payout that could roll back.
      const [oldest] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "WithdrawalRequest"
        WHERE "withdrawalAgentId" = ${agentId} AND status = 'PENDING'
        ORDER BY "createdAt" ASC, id ASC
        LIMIT 1 FOR UPDATE
      `;
      if (!oldest) throw new Error("REQUEST_ALREADY_PROCESSED");
      if (oldest.id !== requestId) return null;

      const claim = await tx.withdrawalRequest.updateMany({
        where: {
          id: requestId,
          withdrawalAgentId: agentId,
          status: "PENDING",
        },
        data: {
          status: "APPROVED",
          paymentConfirmed: true,
        },
      });

      if (claim.count === 0) {
        throw new Error("REQUEST_ALREADY_PROCESSED");
      }

      await setWalletMovement(tx, "WITHDRAWAL_AGENT_REIMBURSEMENT", requestId);
      await tx.user.update({
        where: { id: agentId },
        data: { balance: { increment: request.amount } },
      });

      await payAgentCommission(tx, { kind: "Withdrawal", ownerId: agentId }, requestId, request.amount);
      return tx.withdrawalRequest.findUniqueOrThrow({
        where: { id: requestId },
        include: {
          user: {
            select: { id: true, name: true, phone: true },
          },
          withdrawalAgent: {
            select: { id: true, name: true, balance: true },
          },
        },
      });
    });

    if (!updated) {
      return res.status(409).json({ message: "Approve your oldest pending withdrawal first." });
    }
    return res.json({
      message: "Withdrawal approved",
      withdrawal: updated,
    });
  } catch (error) {
    if (error instanceof InsufficientCommissionFunds) return res.status(409).json({ message: error.message });
    if (error instanceof Error && error.message === "REQUEST_ALREADY_PROCESSED") {
      return res.status(400).json({
        message: "Request already processed",
      });
    }

    return res.status(500).json({ message: "Server Error" });
  }
};

export const rejectWithdrawalRequest = async (
  req: AuthRequest,
  res: Response
) => {
  try {
    const agentId = req.user?.userId;
    const requestId = getRequestId(req.params.id);

    if (!agentId) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    if (!requestId) {
      return res.status(400).json({ message: "Invalid request id" });
    }

    const parsed = rejectWithdrawalSchema.safeParse(req.body);

    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return res.status(400).json({
        message: issue?.message ?? "Invalid request body",
      });
    }

    const request = await getAssignedRequest(requestId, agentId);

    if (!request) {
      return res.status(404).json({ message: "Withdrawal request not found" });
    }

    if (TERMINAL_STATUSES.has(request.status)) {
      return res.status(400).json({
        message: `Request already ${request.status.toLowerCase()}`,
      });
    }

    const updated = await prisma.$transaction(async (tx) => {
      const claim = await tx.withdrawalRequest.updateMany({
        where: {
          id: requestId,
          withdrawalAgentId: agentId,
          status: "PENDING",
        },
        data: {
          status: "REJECTED",
          rejectionReason: parsed.data.reason,
        },
      });

      if (claim.count === 0) {
        throw new Error("REQUEST_ALREADY_PROCESSED");
      }

      const current = await tx.withdrawalRequest.findUniqueOrThrow({
        where: { id: requestId },
      });

      await setWalletMovement(tx, "WITHDRAWAL_REFUND", requestId);
      await tx.user.update({
        where: { id: current.userId },
        data: { balance: { increment: current.amount }, withdrawableWinnings: { increment: current.winningsDebited } },
      });

      return tx.withdrawalRequest.findUniqueOrThrow({
        where: { id: requestId },
        include: {
          user: {
            select: { id: true, name: true, phone: true, balance: true },
          },
          withdrawalAgent: {
            select: { id: true, name: true },
          },
        },
      });
    });

    return res.json({
      message: "Withdrawal rejected and amount refunded",
      withdrawal: updated,
    });
  } catch (error) {
    if (error instanceof Error && error.message === "REQUEST_ALREADY_PROCESSED") {
      return res.status(400).json({
        message: "Request already processed",
      });
    }

    return res.status(500).json({ message: "Server Error" });
  }
};
