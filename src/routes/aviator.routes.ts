import express from "express";
import {
  getAviatorHistory,
  getAviatorState,
  postAviatorBet,
  postAviatorCashout,
} from "../controllers/aviator.controller";
import {
  authMiddleware,
  aviatorAuthMiddleware,
  requireAviatorPlayerRole,
} from "../middleware/auth.middleware";
import { requireAviatorEnabled } from "../middleware/aviator.middleware";
import { betRateLimiter } from "../middleware/rateLimit.middleware";

const router = express.Router();

router.get(
  "/state",
  authMiddleware,
  requireAviatorPlayerRole,
  requireAviatorEnabled,
  getAviatorState
);
router.get(
  "/history",
  authMiddleware,
  requireAviatorPlayerRole,
  requireAviatorEnabled,
  getAviatorHistory
);

router.post(
  "/bet",
  aviatorAuthMiddleware,
  requireAviatorPlayerRole,
  requireAviatorEnabled,
  betRateLimiter,
  postAviatorBet
);

router.post(
  "/cashout",
  aviatorAuthMiddleware,
  requireAviatorPlayerRole,
  requireAviatorEnabled,
  betRateLimiter,
  postAviatorCashout
);

export default router;
