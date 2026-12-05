import type { Response, NextFunction } from "express";
import { Role } from "@prisma/client";
import { authMiddleware, type AuthRequest } from "./auth.middleware";

export function adminMiddleware(req: AuthRequest, res: Response, next: NextFunction) {
  return authMiddleware(req, res, () => {
    if (req.user?.role !== Role.ADMIN) {
      return res.status(403).json({ message: "Admin only" });
    }
    if (!req.user.adminVerified) {
      return res.status(403).json({
        message: "Admin passcode verification required",
        requiresAdminPasscode: true,
      });
    }
    res.set("Cache-Control", "private, no-store");
    next();
  });
}