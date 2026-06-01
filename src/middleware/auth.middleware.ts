import { Response, NextFunction } from "express";
import { Agent, Role } from "@prisma/client";
import {
  extractBearerToken,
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
    const token = extractBearerToken(req.headers.authorization);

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
    const token = extractBearerToken(req.headers.authorization);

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

const PLAYER_OR_ADMIN_ROLES: Role[] = [Role.USER, Role.ADMIN];

/** Color game, Aviator, etc. — players and admins; not agents or withdraw agents. */
export const requirePlayerOrAdminRole = (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  if (!req.user?.role || !PLAYER_OR_ADMIN_ROLES.includes(req.user.role)) {
    return res.status(403).json({
      message: "Only player or admin accounts can access this feature",
      code: "PLAYER_ONLY",
    });
  }

  next();
};

/** @deprecated Alias for requirePlayerOrAdminRole */
export const requireAviatorPlayerRole = requirePlayerOrAdminRole;
