import { Response, NextFunction } from "express";
import { Role } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../config/prisma";
import type { AuthRequest } from "../middleware/auth.middleware";
import { checkAndActivateReferralCode } from "../services/referral.service";

const rejectWithdrawalSchema = z.object({
  reason: z.string().min(1, "Rejection reason is required"),
});

const TERMINAL_STATUSES = new Set(["APPROVED", "REJECTED"]);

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
      orderBy: { createdAt: "desc" },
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

    const agent = await prisma.user.findUnique({
      where: { id: agentId },
      select: { balance: true },
    });

    if (!agent) {
      return res.status(404).json({ message: "Agent not found" });
    }

    if (agent.balance < request.amount) {
      return res.status(400).json({
        message: "Insufficient agent available balance",
      });
    }

    const updated = await prisma.$transaction(async (tx) => {
      const agentDebit = await tx.user.updateMany({
        where: {
          id: agentId,
          balance: { gte: request.amount },
        },
        data: { balance: { decrement: request.amount } },
      });

      if (agentDebit.count === 0) {
        throw new Error("INSUFFICIENT_AGENT_BALANCE");
      }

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
        await tx.user.update({
          where: { id: agentId },
          data: { balance: { increment: request.amount } },
        });
        throw new Error("REQUEST_ALREADY_PROCESSED");
      }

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

    return res.json({
      message: "Withdrawal approved",
      withdrawal: updated,
    });
  } catch (error) {
    if (error instanceof Error && error.message === "REQUEST_ALREADY_PROCESSED") {
      return res.status(400).json({
        message: "Request already processed",
      });
    }

    if (error instanceof Error && error.message === "INSUFFICIENT_AGENT_BALANCE") {
      return res.status(400).json({
        message: "Insufficient agent available balance",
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

      await tx.user.update({
        where: { id: current.userId },
        data: { balance: { increment: current.amount } },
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

    await checkAndActivateReferralCode(updated.user.id);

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
