import { Response, NextFunction } from "express";
import { OtpType } from "@prisma/client";
import type { AuthRequest } from "./auth.middleware";
import { verifyOtpActionToken } from "../utils/otp/otpActionToken";
import { consumeVerifiedSession } from "../services/otp.service";

export const requireWalletOtpMiddleware = (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const userId = req.user?.userId;
    const otpActionToken =
      typeof req.body?.otpActionToken === "string"
        ? req.body.otpActionToken
        : null;

    if (!userId || !otpActionToken) {
      return res.status(403).json({
        message: "OTP verification required for this wallet action",
      });
    }

    const payload = verifyOtpActionToken(
      otpActionToken,
      OtpType.WALLET_VERIFICATION,
      userId
    );

    req.walletOtpSessionId = payload.sessionId;
    next();
  } catch {
    return res.status(403).json({
      message: "Invalid or expired OTP verification",
    });
  }
};

const consumeWalletOtpAfterSuccess = async (req: AuthRequest): Promise<void> => {
  const sessionId = req.walletOtpSessionId;

  if (!sessionId) {
    return;
  }

  try {
    await consumeVerifiedSession(sessionId, OtpType.WALLET_VERIFICATION);
  } catch {
    // Token already consumed or expired; wallet action already succeeded.
  }
};

export const consumeWalletOtpOnFinish = (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  res.on("finish", () => {
    if (res.statusCode >= 200 && res.statusCode < 300) {
      void consumeWalletOtpAfterSuccess(req);
    }
  });

  next();
};
