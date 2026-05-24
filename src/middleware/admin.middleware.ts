import { Response, NextFunction } from "express";
import { Role } from "@prisma/client";
import { prisma } from "../config/prisma";
import {
  extractBearerToken,
  verifyAccessToken,
} from "../utils/security/jwt";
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

    const user = await prisma.user.findUnique({
      where: { id: decoded.userId },
      select: { id: true, role: true },
    });

    if (!user || user.role !== Role.ADMIN) {
      return res.status(403).json({ message: "Admin only" });
    }

    req.user = {
      userId: user.id,
      role: user.role,
      adminVerified: true,
    };

    next();
  } catch {
    return res.status(401).json({ message: "Invalid token" });
  }
};
