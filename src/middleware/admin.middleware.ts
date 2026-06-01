import { Response, NextFunction } from "express";
import { Role } from "@prisma/client";
import {
  extractBearerToken,
  verifyAccessToken,
} from "../utils/security/jwt";
import {
  sessionRevokedResponse,
  validateActiveSession,
} from "../services/authSession.service";
import type { AuthRequest } from "./auth.middleware";

export const adminMiddleware = async (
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

    if (decoded.role !== Role.ADMIN) {
      return res.status(403).json({ message: "Admin only" });
    }

    if (!decoded.adminVerified) {
      return res.status(403).json({
        message: "Admin passcode verification required",
        requiresAdminPasscode: true,
      });
    }

    const session = await validateActiveSession(decoded);

    if (!session.ok) {
      if (session.reason === "revoked") {
        return res.status(401).json(sessionRevokedResponse());
      }

      return res.status(401).json({ message: "Invalid token" });
    }

    if (session.user.role !== Role.ADMIN) {
      return res.status(403).json({ message: "Admin only" });
    }

    req.user = {
      userId: session.user.userId,
      role: session.user.role,
      tokenVersion: decoded.tokenVersion,
      adminVerified: true,
    };

    next();
  } catch {
    return res.status(401).json({ message: "Invalid token" });
  }
};
