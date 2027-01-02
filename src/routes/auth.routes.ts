import { signSocketTicket } from "../utils/security/jwt";
import express from "express";
import type { AuthRequest } from "../middleware/auth.middleware";
import { prisma } from "../config/prisma";
import { Response, NextFunction } from "express";
import {
  getMe,
  getReferralInfo,
  login,
  logout,
  register,
  verifyAdminPasscodeHandler,
} from "../controllers/auth.controller";
import {
  resetPassword,
  saveBankDetails,
  sendBankVerificationOtp,
  sendChangePhoneOtp,
  sendForgotPasswordOtp,
  sendLoginOtp,
  sendRegistrationOtp,
  verifyBankVerificationOtp,
  verifyChangePhoneOtp,
  verifyForgotPasswordOtp,
  verifyLoginOtp,
  verifyRegistrationOtp,
} from "../controllers/otp.controller";
import { authMiddleware } from "../middleware/auth.middleware";
import {
  adminPasscodeRateLimiter,
  loginRateLimiter,
  otpRateLimiter,
  apiRateLimiter,
  registerRateLimiter,
  sendLoginOtpRateLimiter,
  sendRegistrationOtpRateLimiter,
  verifyLoginOtpRateLimiter,
} from "../middleware/rateLimit.middleware";

const router = express.Router();

router.post("/register", registerRateLimiter, register);
router.post("/login", loginRateLimiter, login);
router.post("/send-registration-otp", sendRegistrationOtpRateLimiter, sendRegistrationOtp);
router.post("/verify-registration-otp", registerRateLimiter, verifyRegistrationOtp);
router.post("/send-login-otp", sendLoginOtpRateLimiter, sendLoginOtp);
router.post("/verify-login-otp", verifyLoginOtpRateLimiter, verifyLoginOtp);
router.post("/forgot-password/send-otp", otpRateLimiter, sendForgotPasswordOtp);
router.post("/forgot-password/verify-otp", otpRateLimiter, verifyForgotPasswordOtp);
router.post("/reset-password", loginRateLimiter, resetPassword);
router.post("/bank/send-otp", authMiddleware, otpRateLimiter, sendBankVerificationOtp);
router.post("/bank/verify-otp", authMiddleware, otpRateLimiter, verifyBankVerificationOtp);
router.post("/bank/save", authMiddleware, saveBankDetails);
router.post("/change-phone/send-otp", authMiddleware, otpRateLimiter, sendChangePhoneOtp);
router.post("/change-phone/verify-otp", authMiddleware, otpRateLimiter, verifyChangePhoneOtp);
router.post(
  "/admin/verify-passcode",
  adminPasscodeRateLimiter,
  loginRateLimiter,
  authMiddleware,
  verifyAdminPasscodeHandler
);
router.post("/logout", authMiddleware, logout);
router.post("/socket-ticket", apiRateLimiter, authMiddleware, (req: AuthRequest, res) => {
  if (!req.user) return res.sendStatus(401);
  return res.set("Cache-Control", "no-store").json({ ticket: signSocketTicket(req.user) });
});
router.get("/me", authMiddleware, getMe);
router.get("/referral/history", authMiddleware, async (req: AuthRequest, res) => {
  const before = req.query.before === undefined ? undefined : Number(req.query.before);
  if (before !== undefined && (!Number.isSafeInteger(before) || before < 1 || before > 2147483647)) {
    return res.status(400).json({ message: "Invalid referral history cursor" });
  }

  const where = { referredById: req.user!.userId };
  const dayMs = 86400000;
  const istOffset = 330 * 60000;
  const start = Math.floor((Date.now() + istOffset) / dayMs) * dayMs - istOffset;
  const [total, second, third, today, rows, commissions, rewards] = await prisma.$transaction([
    prisma.user.count({ where }),
    prisma.user.count({ where: { referredBy: where } }),
    prisma.user.count({ where: { referredBy: { referredBy: where } } }),
    prisma.user.count({ where: { ...where, createdAt: { gte: new Date(start), lt: new Date(start + dayMs) } } }),
    prisma.user.findMany({
      where: { ...where, publicId: { lt: before } },
      select: { publicId: true, name: true, createdAt: true },
      orderBy: { publicId: "desc" }, take: 21,
    }),
    prisma.referralCommission.aggregate({ where: { referrerId: where.referredById }, _sum: { commission: true } }),
    prisma.$queryRaw<{ amount: number }[]>`
      SELECT COALESCE(SUM((metadata::jsonb->>'amount')::numeric), 0)::float8 AS amount
      FROM "AuditLog" WHERE "userId" = ${where.referredById} AND action = 'FIRST_DEPOSIT_REFERRAL_REWARD'
    `,
  ], { isolationLevel: "RepeatableRead" });
  const totalEarnings = Math.round(((commissions._sum.commission ?? 0) + rewards[0].amount) * 100) / 100;
  const entries = rows.slice(0, 20);
  res.set("Cache-Control", "private, no-store").json({
    total, today, totalEarnings, entries, next: rows.length > 20 ? entries[19].publicId : null,
    membersByLevel: { level1: total, level2: second, level3: third },
    depositRewards: Math.round(rewards[0].amount * 100) / 100,
  });
});
router.get("/referral", authMiddleware, getReferralInfo);

export default router;
