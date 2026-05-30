import rateLimit from "express-rate-limit";
import type { Request } from "express";
import type { AuthRequest } from "./auth.middleware";

const rateLimitResponse = {
  message: "Too many requests. Please try again later.",
};

const createLimiter = (windowMs: number, max: number) =>
  rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    message: rateLimitResponse,
  });

const createRouteLimiter = (routeKey: string, windowMs: number, max: number) =>
  rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    message: rateLimitResponse,
    keyGenerator: (req: Request) => `${routeKey}:${getClientIpKey(req)}`,
  });

export const loginRateLimiter = createLimiter(
  Number(process.env.RATE_LIMIT_LOGIN_WINDOW_MS ?? 15 * 60 * 1000),
  Number(process.env.RATE_LIMIT_LOGIN_MAX ?? 5)
);

/** Send-login-OTP only — separate bucket from verify and from registration. */
export const sendLoginOtpRateLimiter = createRouteLimiter(
  "send-login-otp",
  Number(process.env.RATE_LIMIT_SEND_LOGIN_OTP_WINDOW_MS ?? 15 * 60 * 1000),
  Number(process.env.RATE_LIMIT_SEND_LOGIN_OTP_MAX ?? 15)
);

export const verifyLoginOtpRateLimiter = createRouteLimiter(
  "verify-login-otp",
  Number(process.env.RATE_LIMIT_VERIFY_LOGIN_OTP_WINDOW_MS ?? 15 * 60 * 1000),
  Number(process.env.RATE_LIMIT_VERIFY_LOGIN_OTP_MAX ?? 20)
);

export const sendRegistrationOtpRateLimiter = createRouteLimiter(
  "send-registration-otp",
  Number(process.env.RATE_LIMIT_SEND_REGISTER_OTP_WINDOW_MS ?? 60 * 60 * 1000),
  Number(process.env.RATE_LIMIT_SEND_REGISTER_OTP_MAX ?? 10)
);

export const registerRateLimiter = createLimiter(
  Number(process.env.RATE_LIMIT_REGISTER_WINDOW_MS ?? 60 * 60 * 1000),
  Number(process.env.RATE_LIMIT_REGISTER_MAX ?? 3)
);

export const betRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: rateLimitResponse,
  keyGenerator: (req: Request) => {
    const authReq = req as AuthRequest;
    return authReq.user?.userId ?? getClientIpKey(req);
  },
});

export const withdrawRateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: rateLimitResponse,
  keyGenerator: (req: Request) => {
    const authReq = req as AuthRequest;
    return authReq.user?.userId ?? getClientIpKey(req);
  },
});

export const otpRateLimiter = createLimiter(60 * 60 * 1000, 20);

export const apiRateLimiter = createLimiter(60 * 1000, 120);

export const adminPasscodeRateLimiter = createLimiter(15 * 60 * 1000, 5);

const getClientIpKey = (req: Request): string => {
  const forwarded = req.headers["x-forwarded-for"];

  if (typeof forwarded === "string") {
    return forwarded.split(",")[0]?.trim() ?? req.ip ?? "unknown";
  }

  return req.ip ?? "unknown";
};
