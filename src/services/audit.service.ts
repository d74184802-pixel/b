import { prisma } from "../config/prisma";
import { getClientIp } from "../utils/security/clientIp";
import type { Request } from "express";
import type { AuthRequest } from "../middleware/auth.middleware";

type AuditInput = {
  req?: Request | AuthRequest;
  userId?: string | null;
  role?: string | null;
  action: string;
  resource?: string;
  metadata?: Record<string, unknown>;
};

export const logAudit = async ({
  req,
  userId,
  role,
  action,
  resource,
  metadata,
}: AuditInput): Promise<void> => {
  try {
    await prisma.auditLog.create({
      data: {
        userId:
          userId ??
          (req && "user" in req ? (req as AuthRequest).user?.userId : null) ??
          null,
        role:
          role ??
          (req && "user" in req ? (req as AuthRequest).user?.role : null) ??
          null,
        action,
        resource,
        metadata: metadata ? JSON.stringify(metadata) : null,
        ip: req ? getClientIp(req) : null,
        userAgent:
          typeof req?.headers["user-agent"] === "string"
            ? req.headers["user-agent"]
            : null,
      },
    });
  } catch (error) {
    console.error("Audit log failed", error);
  }
};

export const logLoginAttempt = async (
  req: Request,
  phone: string,
  success: boolean,
  userId?: string
) => {
  await logAudit({
    req,
    userId: userId ?? null,
    action: success ? "LOGIN_SUCCESS" : "LOGIN_FAILED",
    resource: "auth",
    metadata: { phone: phone.slice(-4).padStart(phone.length, "*") },
  });
};
