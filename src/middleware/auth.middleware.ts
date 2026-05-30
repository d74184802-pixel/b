import { Response, NextFunction } from "express";
import { Agent, Role } from "@prisma/client";
import { prisma } from "../config/prisma";
import {
  extractBearerToken,
  JwtPayload,
  verifyAccessToken,
} from "../utils/security/jwt";
import type { Request } from "express";
import type { SecurePlaceBetBody } from "../validators/bet.validator";

export interface AuthRequest extends Request {
  user?: JwtPayload;
  secureBet?: SecurePlaceBetBody & { roundId: string };
  addMoneyAgent?: Agent;
  walletOtpSessionId?: string;
}

export const authMiddleware = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const token = extractBearerToken(req.headers.authorization);

    if (!token) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const decoded = verifyAccessToken(token);

    const user = await prisma.user.findUnique({
      where: { id: decoded.userId },
      select: { id: true, role: true },
    });

    if (!user) {
      return res.status(401).json({ message: "Invalid token" });
    }

    if (user.role !== decoded.role) {
      return res.status(401).json({ message: "Invalid token" });
    }

    req.user = {
      userId: user.id,
      role: user.role,
      adminVerified: decoded.adminVerified === true,
    };

    next();
  } catch {
    return res.status(401).json({ message: "Invalid token" });
  }
};

export const optionalAuthMiddleware = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const token = extractBearerToken(req.headers.authorization);

    if (!token) {
      next();
      return;
    }

    const decoded = verifyAccessToken(token);
    req.user = decoded;
    next();
  } catch {
    next();
  }
};

export const requireUserRole = (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  if (req.user?.role !== Role.USER) {
    return res.status(403).json({ message: "Forbidden" });
  }

  next();
};
