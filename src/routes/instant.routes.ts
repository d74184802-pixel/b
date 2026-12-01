import express from "express";
import { getInstantHistory, postInstantPlay } from "../controllers/instant.controller";
import { authMiddleware, requirePlayerOrAdminRole } from "../middleware/auth.middleware";
import { betRateLimiter } from "../middleware/rateLimit.middleware";

const router = express.Router();

router.get("/:game/history", authMiddleware, requirePlayerOrAdminRole, getInstantHistory);

router.post(
  "/:game/play",
  authMiddleware,
  requirePlayerOrAdminRole,
  betRateLimiter,
  postInstantPlay
);

export default router;
