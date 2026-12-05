import {proofLink} from "../utils/agentPendingPayload";
import { payAgentCommission, InsufficientCommissionFunds } from "../services/agentCommission.service";
import { Response, NextFunction } from "express";
import { Prisma, Role } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../config/prisma";
import type { AuthRequest } from "../middleware/auth.middleware";
import {
  deactivateOrphanedAgentProfiles,
  fetchAgentPendingRequests,
  getAgentSocketUserId,

  resolveAgentForUserId,
} from "../services/agent.service";
import { isAgentUserOnline } from "../services/agentPresence.service";
import { generateUniqueReferralCode, payFirstDepositReferral } from "../services/referral.service";
import {
  emitWalletPaymentEvent,
} from "../socket/socket";
import { buildOtpOnlyEmail, hashOtpOnlyPassword } from "../utils/otp/otpOnlyUser";
import { InvalidPhoneError, normalizePhone } from "../utils/otp/normalizePhone";

const rejectAddMoneySchema = z.object({
  requestId: z.string().min(1).optional(),
  remarks: z.string().trim().optional().default(""),
});


const createAgentSchema = z.object({
  name: z.string().trim().min(1, "name is required"),
  phone: z
    .string()
    .min(10, "Valid phone is required")
    .transform((value) => normalizePhone(value)),
  upiId: z.string().trim().min(1, "upiId is required"),
  currentBalance: z.literal(0).optional().default(0),
  isActive: z.boolean().optional().default(true),
});

const toggleAgentSchema = z.object({
  agentId: z.string().min(1).optional(),
  isActive: z.boolean().optional(),
});

const getRequestKey = (req: AuthRequest): string | null => {
  const paramId = typeof req.params.id === "string" ? req.params.id : null;
  const bodyId =
    typeof req.body?.requestId === "string" ? req.body.requestId : null;

  return paramId ?? bodyId;
};

const todayBounds = () => {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return { start, end };
};


const lockAddMoneyRequest = (tx: Prisma.TransactionClient, id: string) =>
  tx.$queryRaw`SELECT "id" FROM "AddMoneyRequest" WHERE "id" = ${id} FOR UPDATE`;

const lockAgent = (tx: Prisma.TransactionClient, id: string) =>
  tx.$queryRaw`SELECT "id" FROM "Agent" WHERE "id" = ${id} FOR UPDATE`;

const resolveAuthenticatedAgent = async (req: AuthRequest) => {
  if (req.user?.role !== Role.Agent || !req.user.userId) {
    return null;
  }

  return resolveAgentForUserId(req.user.userId);
};

export const addMoneyAgentMiddleware = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  const agent = await resolveAuthenticatedAgent(req);

  if (!agent) {
    return res.status(403).json({ message: "Agent only" });
  }

  if (!agent.isActive) {
    return res.status(403).json({ message: "Agent is inactive" });
  }

  req.addMoneyAgent = agent;
  next();
};

export const getAddMoneyHistory = async (req: AuthRequest, res: Response) => {
  try {
    if (!req.user?.userId) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const history = await prisma.addMoneyRequest.findMany({
      where: { userId: req.user.userId },
      orderBy: { createdAt: "desc" },
      include: { agent: { select: { name: true } } },
    });

    return res.json(
      history.map((item) => ({
        screenshotUrl: proofLink(item).screenshotUrl,
        id: item.id,
        requestId: item.requestId,
        amount: item.amount,
        agentName: item.agent.name,
        transactionId: item.transactionId,
        status: item.status,
        remarks: item.remarks,
        createdAt: item.createdAt,
      }))
    );
  } catch {
    return res.status(500).json({ message: "Server Error" });
  }
};

export const getAgentDashboard = async (req: AuthRequest, res: Response) => {
  try {
    const agent = req.addMoneyAgent;

    if (!agent) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const { start, end } = todayBounds();
    const [freshAgent, pendingCount, approvedToday, rejectedToday] =
      await Promise.all([
        prisma.agent.findUniqueOrThrow({
          where: { id: agent.id },
          select: { currentBalance: true },
        }),
        prisma.addMoneyRequest.count({
          where: { agentId: agent.id, status: { in: ["PAYMENT_SUBMITTED","UNDER_VERIFICATION"] } },
        }),
        prisma.addMoneyRequest.count({
          where: {
            agentId: agent.id,
            status: "APPROVED",
            updatedAt: { gte: start, lt: end },
          },
        }),
        prisma.addMoneyRequest.count({
          where: {
            agentId: agent.id,
            status: "REJECTED",
            updatedAt: { gte: start, lt: end },
          },
        }),
      ]);

    return res.json({
      currentBalance: freshAgent.currentBalance,
      pendingCount,
      approvedToday,
      rejectedToday,
    });
  } catch {
    return res.status(500).json({ message: "Server Error" });
  }
};

export const getAgentPendingRequests = async (
  req: AuthRequest,
  res: Response
) => {
  try {
    const agent = req.addMoneyAgent;

    if (!agent) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const requests = await fetchAgentPendingRequests(agent.id);

    return res.json(requests);
  } catch {
    return res.status(500).json({ message: "Server Error" });
  }
};

export const approveAddMoneyRequest = async (
  req: AuthRequest,
  res: Response
) => {
  try {
    const agent = req.addMoneyAgent;
    const requestKey = getRequestKey(req);

    if (!agent) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    if (!requestKey) {
      return res.status(400).json({ message: "Invalid request id" });
    }

    const result = await prisma.$transaction(
      async (tx) => {
        const request = await tx.addMoneyRequest.findFirst({
          where: {
            agentId: agent.id,
            OR: [{ id: requestKey }, { requestId: requestKey }],
          },
        });

        if (!request) {
          throw new Error("REQUEST_NOT_FOUND");
        }

        if (!request.transactionId || (request.status !== "UNDER_VERIFICATION" && request.status !== "PAYMENT_SUBMITTED")) {
          throw new Error("REQUEST_ALREADY_PROCESSED");
        }

        await lockAddMoneyRequest(tx, request.id);
        await lockAgent(tx, agent.id);

        if (!(await tx.agent.findUnique({where:{id:agent.id}, select:{isActive:true}}))?.isActive) throw new Error("Agent inactive");
        const claim = await tx.addMoneyRequest.updateMany({
          where: { id: request.id, agentId: agent.id, status: { in: ["PAYMENT_SUBMITTED","UNDER_VERIFICATION"] } },
          data: { status: "APPROVED", remarks: null },
        });

        if (claim.count === 0) {
          throw new Error("REQUEST_ALREADY_PROCESSED");
        }

        const debit = await tx.agent.updateMany({
          where: {
            id: agent.id,
            currentBalance: { gte: request.amount },
          },
          data: { currentBalance: { decrement: request.amount } },
        });

        if (debit.count === 0) {
          throw new Error("INSUFFICIENT_AGENT_BALANCE");
        }

        const user = await tx.user.update({
          where: { id: request.userId },
          data: { balance: { increment: request.amount } },
          select: { id: true, balance: true, referredById: true },
        });

        await payAgentCommission(tx, { kind: "Recharge", agentId: agent.id, ownerId: agent.userId ?? agent.id }, request.id, request.amount);
        await payFirstDepositReferral(tx, user.id, user.referredById, request.id);

        await tx.auditLog.create({
          data: {
            userId: request.userId,
            role: Role.USER,
            action: "ADD_MONEY_CONFIRMED",
            resource: request.id,
            metadata: JSON.stringify({
              amount: request.amount,
              agentId: agent.id,
              transactionId: request.transactionId,
            }),
          },
        });

        const updated = await tx.addMoneyRequest.findUniqueOrThrow({
          where: { id: request.id },
          include: {
            user: { select: { id: true, name: true, phone: true } },
            agent: { select: { id: true, name: true, currentBalance: true } },
          },
        });

        return { updated, balance: user.balance };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
    );

    emitWalletPaymentEvent(result.updated.userId, "payment-confirmed", {
      requestId: result.updated.requestId,
      amount: result.updated.amount,
      status: result.updated.status,
      balance: result.balance,
      updatedBalance: result.balance,
      message: `₹${result.updated.amount} added to your wallet`,
    });

    return res.json({
      message: "Add money request approved",
      request: result.updated,
      balance: result.balance,
    });
  } catch (error) {
    if (error instanceof InsufficientCommissionFunds) return res.status(409).json({ message: error.message });
    if (error instanceof Error && error.message === "REQUEST_NOT_FOUND") {
      return res.status(404).json({ message: "Add money request not found" });
    }

    if (error instanceof Error && error.message === "REQUEST_ALREADY_PROCESSED") {
      return res.status(400).json({ message: "Request already processed" });
    }

    if (error instanceof Error && error.message === "INSUFFICIENT_AGENT_BALANCE") {
      return res.status(400).json({ message: "Insufficient agent balance" });
    }

    return res.status(500).json({ message: "Server Error" });
  }
};

export const rejectAddMoneyRequest = async (
  req: AuthRequest,
  res: Response
) => {
  try {
    const agent = req.addMoneyAgent;
    const requestKey = getRequestKey(req);

    if (!agent) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    if (!requestKey) {
      return res.status(400).json({ message: "Invalid request id" });
    }

    const parsed = rejectAddMoneySchema.safeParse({
      ...req.body,
      requestId: requestKey,
    });

    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return res.status(400).json({
        message: issue?.message ?? "Invalid request body",
      });
    }

    const updated = await prisma.$transaction(
      async (tx) => {
        const request = await tx.addMoneyRequest.findFirst({
          where: {
            agentId: agent.id,
            OR: [{ id: requestKey }, { requestId: requestKey }],
          },
        });

        if (!request) {
          throw new Error("REQUEST_NOT_FOUND");
        }

        if (!request.transactionId || (request.status !== "UNDER_VERIFICATION" && request.status !== "PAYMENT_SUBMITTED")) {
          throw new Error("REQUEST_ALREADY_PROCESSED");
        }

        await lockAddMoneyRequest(tx, request.id);

        if (!(await tx.agent.findUnique({where:{id:agent.id}, select:{isActive:true}}))?.isActive) throw new Error("Agent inactive");
        const claim = await tx.addMoneyRequest.updateMany({
          where: { id: request.id, agentId: agent.id, status: { in: ["PAYMENT_SUBMITTED","UNDER_VERIFICATION"] } },
          data: {
            status: "REJECTED",
            remarks: parsed.data.remarks || null,
          },
        });

        if (claim.count === 0) {
          throw new Error("REQUEST_ALREADY_PROCESSED");
        }

        await tx.auditLog.create({data:{userId:agent.userId,action:"Recharge rejected",resource:request.id}});
        return tx.addMoneyRequest.findUniqueOrThrow({
          where: { id: request.id },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
    );

    emitWalletPaymentEvent(updated.userId, "payment-rejected", {
      requestId: updated.requestId,
      amount: updated.amount,
      status: updated.status,
      remarks: updated.remarks,
    });

    return res.json({
      message: "Add money request rejected",
      request: updated,
    });
  } catch (error) {
    if (error instanceof Error && error.message === "REQUEST_NOT_FOUND") {
      return res.status(404).json({ message: "Add money request not found" });
    }

    if (error instanceof Error && error.message === "REQUEST_ALREADY_PROCESSED") {
      return res.status(400).json({ message: "Request already processed" });
    }

    return res.status(500).json({ message: "Server Error" });
  }
};

export const getAdminAgents = async (_req: AuthRequest, res: Response) => {
  try {
    await deactivateOrphanedAgentProfiles();

    const agents = await prisma.agent.findMany({
      where: {
        user: { role: Role.Agent },
      },
      orderBy: { createdAt: "desc" },
    });

    return res.json({
      agents: agents.map((agent) => ({
        ...agent,
        isOnline: isAgentUserOnline(getAgentSocketUserId(agent)),
      })),
    });
  } catch {
    return res.status(500).json({ message: "Server Error" });
  }
};

export const createAgent = async (req: AuthRequest, res: Response) => {
  try {
    const parsed = createAgentSchema.safeParse(req.body);

    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return res.status(400).json({
        message: issue?.message ?? "Invalid request body",
      });
    }

    const { name, phone, upiId, currentBalance, isActive } = parsed.data;

    const existingUser = await prisma.user.findFirst({
      where: { phone },
      select: { id: true, phone: true },
    });

    if (existingUser) {
      return res.status(400).json({ message: "Phone number already registered" });
    }

    const email = buildOtpOnlyEmail(phone);
    const hashedPassword = await hashOtpOnlyPassword();
    const referralCode = await generateUniqueReferralCode();

    const { user, agent } = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          name,
          email,
          phone,
          password: hashedPassword,
          role: Role.Agent,
          referralCode,
          referralCodeActive: true,
        },
        select: { id: true, name: true, phone: true, role: true },
      });

      const agent = await tx.agent.create({
        data: {
          id: user.id,
          userId: user.id,
          name,
          phone,
          upiId,
          currentBalance,
          isActive,
        },
      });

      return { user, agent };
    });

    return res.status(201).json({
      message: "Agent created",
      user: { id: user.id, name: user.name, phone: user.phone, role: user.role },
      agent: {
        ...agent,
        isOnline: isAgentUserOnline(getAgentSocketUserId(agent)),
      },
    });
  } catch (error) {
    if (error instanceof InvalidPhoneError) {
      return res.status(400).json({ message: "Enter a valid 10 digit phone number" });
    }

    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return res.status(400).json({ message: "Phone or email already exists" });
    }

    return res.status(500).json({ message: "Server Error" });
  }
};

export const toggleAgent = async (req: AuthRequest, res: Response) => {
  try {
    const parsed = toggleAgentSchema.safeParse({
      ...req.body,
      agentId: req.params.id ?? req.body?.agentId,
    });

    if (!parsed.success || !parsed.data.agentId) {
      return res.status(400).json({ message: "agentId is required" });
    }

    const current = await prisma.agent.findUnique({
      where: { id: parsed.data.agentId },
      select: { isActive: true },
    });

    if (!current) {
      return res.status(404).json({ message: "Agent not found" });
    }

    const agent = await prisma.agent.update({
      where: { id: parsed.data.agentId },
      data: {
        isActive: parsed.data.isActive ?? !current.isActive,
      },
    });

    return res.json({
      message: "Agent status updated",
      agent: {
        ...agent,
        isOnline: isAgentUserOnline(getAgentSocketUserId(agent)),
      },
    });
  } catch {
    return res.status(500).json({ message: "Server Error" });
  }
};
