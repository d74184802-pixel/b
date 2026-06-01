import { Response, NextFunction } from "express";
import type { AuthRequest } from "./auth.middleware";
import {
  getAviatorUnavailableReason,
  isAviatorEnabled,
} from "../services/aviator/aviatorAvailability.service";
import { isAviatorPaused } from "../services/aviator/aviatorMaintenance.service";

export const requireAviatorEnabled = async (
  _req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  if (!isAviatorEnabled()) {
    // 404 so the frontend demo fallback runs (503 is reserved for maintenance pause).
    return res.status(404).json({
      message:
        getAviatorUnavailableReason() ??
        "Aviator is not available on this server",
    });
  }

  if (await isAviatorPaused()) {
    return res.status(503).json({
      message: "Aviator is temporarily unavailable",
    });
  }

  next();
};
