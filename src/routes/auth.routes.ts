import express from "express";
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
  sendWalletVerificationOtp,
  verifyBankVerificationOtp,
  verifyChangePhoneOtp,
  verifyForgotPasswordOtp,
  verifyLoginOtp,
  verifyRegistrationOtp,
  verifyWalletVerificationOtp,
} from "../controllers/otp.controller";
import { authMiddleware } from "../middleware/auth.middleware";
import {
  loginRateLimiter,
  otpRateLimiter,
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
  authMiddleware,
  verifyAdminPasscodeHandler
);
router.post("/logout", authMiddleware, logout);
router.get("/me", authMiddleware, getMe);
router.get("/referral", authMiddleware, getReferralInfo);

export default router;