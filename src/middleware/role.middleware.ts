import { Response, NextFunction } from "express";
import { Role } from "@prisma/client";
import type { AuthRequest } from "./auth.middleware";

export const requireRoles =
  (...roles: Role[]) =>
  (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user?.role || !roles.includes(req.user.role)) {
      return res.status(403).json({ message: "Forbidden" });
    }

    next();
  };
