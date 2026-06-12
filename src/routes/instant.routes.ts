import express from "express";
import { postInstantPlay } from "../controllers/instant.controller";
import { authMiddleware, requirePlayerOrAdminRole } from "../middleware/auth.middleware";
import { betRateLimiter } from "../middleware/rateLimit.middleware";

const router = express.Router();

router.post(
  "/:game/play",
  authMiddleware,
  requirePlayerOrAdminRole,
  betRateLimiter,
  postInstantPlay
);

export default router;
