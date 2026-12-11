import { requestToken } from "../utils/security/browserSession";
import { Response, NextFunction } from "express";
import { Agent, Role } from "@prisma/client";
import {
  JwtPayload,
  verifyAccessToken,
} from "../utils/security/jwt";
import {
  sessionRevokedResponse,
  validateActiveSession,
} from "../services/authSession.service";
import type { Request } from "express";
import type { SecurePlaceBetBody } from "../validators/bet.validator";

export interface AuthRequest extends Request {
  user?: JwtPayload;
  secureBet?: SecurePlaceBetBody & { roundId: string };
  addMoneyAgent?: Agent;
}

export const authMiddleware = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const token = requestToken(req);

    if (!token) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const decoded = verifyAccessToken(token);
    const session = await validateActiveSession(decoded);

    if (!session.ok) {
      if (session.reason === "revoked") {
        return res.status(401).json(sessionRevokedResponse());
      }

      return res.status(401).json({ message: "Invalid token" });
    }

    req.user = {
      userId: session.user.userId,
      role: session.user.role,
      tokenVersion: decoded.tokenVersion,
      superVerified: decoded.superVerified === true,
      adminVerified: session.user.adminVerified,
    };

    next();
  } catch {
    return res.status(401).json({ message: "Invalid token" });
  }
};

/** Aviator bet/cashout — same single-session check as authMiddleware. */
export const aviatorAuthMiddleware = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const token = requestToken(req);

    if (!token) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const decoded = verifyAccessToken(token);
    const session = await validateActiveSession(decoded);

    if (!session.ok) {
      if (session.reason === "revoked") {
        return res.status(401).json(sessionRevokedResponse());
      }

      return res.status(401).json({ message: "Invalid token" });
    }

    req.user = {
      userId: session.user.userId,
      role: session.user.role,
      tokenVersion: decoded.tokenVersion,
      superVerified: decoded.superVerified === true,
      adminVerified: session.user.adminVerified,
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
    const token = requestToken(req);

    if (!token) {
      next();
      return;
    }

    const decoded = verifyAccessToken(token);
    const session = await validateActiveSession(decoded);

    if (!session.ok) {
      next();
      return;
    }

    req.user = {
      userId: session.user.userId,
      role: session.user.role,
      tokenVersion: decoded.tokenVersion,
      superVerified: decoded.superVerified === true,
      adminVerified: session.user.adminVerified,
    };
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
    return res.status(403).json({
      message: "Only player accounts can access this feature",
      code: "PLAYER_ONLY",
    });
  }

  next();
};

/** Color game, Aviator, etc. — any authenticated account may play. */
export const requirePlayerOrAdminRole = (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  if (!req.user?.userId) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  next();
};

/** @deprecated Alias for requirePlayerOrAdminRole */
export const requireAviatorPlayerRole = requirePlayerOrAdminRole;
