import jwt from "jsonwebtoken";
import { OtpType } from "@prisma/client";
import { env } from "../../config/env";

export type OtpActionTokenPayload = {
  phone: string;
  otpType: OtpType;
  userId?: string;
  sessionId: string;
};

const OTP_ACTION_TOKEN_EXPIRY = "10m";

export const signOtpActionToken = (payload: OtpActionTokenPayload): string => {
  return jwt.sign(payload, env.jwtSecret(), {
    expiresIn: OTP_ACTION_TOKEN_EXPIRY,
    issuer: "color-trading-api",
    audience: "color-trading-otp",
  });
};

export const verifyOtpActionToken = (
  token: string,
  expectedType: OtpType,
  expectedUserId?: string
): OtpActionTokenPayload => {
  const decoded = jwt.verify(token, env.jwtSecret(), {
    issuer: "color-trading-api",
    audience: "color-trading-otp",
  });

  if (
    typeof decoded !== "object" ||
    decoded === null ||
    typeof decoded.phone !== "string" ||
    typeof decoded.otpType !== "string" ||
    typeof decoded.sessionId !== "string"
  ) {
    throw new Error("INVALID_OTP_ACTION_TOKEN");
  }

  if (decoded.otpType !== expectedType) {
    throw new Error("INVALID_OTP_ACTION_TYPE");
  }

  if (expectedUserId && decoded.userId !== expectedUserId) {
    throw new Error("INVALID_OTP_ACTION_USER");
  }

  return {
    phone: decoded.phone,
    otpType: decoded.otpType as OtpType,
    userId: typeof decoded.userId === "string" ? decoded.userId : undefined,
    sessionId: decoded.sessionId,
  };
};
