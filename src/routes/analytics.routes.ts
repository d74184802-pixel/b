import express from "express";

import {
  getCurrentRoundBetAnalytics,
  getSystemBalance,
} from "../controllers/analytics.controller";

import { adminMiddleware } from "../middleware/admin.middleware";

const router = express.Router();

router.get(
  "/current-round-bets",
  adminMiddleware,
  getCurrentRoundBetAnalytics
);
router.get("/system-balance", adminMiddleware, getSystemBalance);

export default router;