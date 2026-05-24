import express from "express";
import {
  getMe,
  getReferralInfo,
  login,
  logout,
  register,
  verifyAdminPasscodeHandler,
} from "../controllers/auth.controller";
import { authMiddleware } from "../middleware/auth.middleware";
import {
  adminPasscodeRateLimiter,
  loginRateLimiter,
  registerRateLimiter,
} from "../middleware/rateLimit.middleware";

const router = express.Router();

router.post("/register", registerRateLimiter, register);
router.post("/login", loginRateLimiter, login);
router.post(
  "/admin/verify-passcode",
  loginRateLimiter,
  authMiddleware,
  adminPasscodeRateLimiter,
  verifyAdminPasscodeHandler
);
router.post("/logout", authMiddleware, logout);
router.get("/me", authMiddleware, getMe);
router.get("/referral", authMiddleware, getReferralInfo);

export default router;