import { Response, NextFunction } from "express";
import { hasPendingWithdrawal } from "../utils/security/wallet";
import type { AuthRequest } from "./auth.middleware";

export const preventDuplicateWithdrawalMiddleware = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  const userId = req.user?.userId;

  if (!userId) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  const pending = await hasPendingWithdrawal(userId);

  if (pending) {
    return res.status(409).json({
      message: "You already have a pending withdrawal request",
    });
  }

  next();
};
