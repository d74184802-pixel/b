import express from "express";
import { getRoundBets, placeBet } from "../controllers/bet.controller";
import { userBetHistoryRouter } from "./history.routes";
import {
  authMiddleware,
  requirePlayerOrAdminRole,
} from "../middleware/auth.middleware";
import { validatePlaceBetMiddleware } from "../middleware/betSecurity.middleware";
import { betRateLimiter } from "../middleware/rateLimit.middleware";

const router = express.Router();

router.post(
  "/",
  authMiddleware,
  requirePlayerOrAdminRole,
  betRateLimiter,
  validatePlaceBetMiddleware,
  placeBet
);
router.post(
  "/place",
  authMiddleware,
  requirePlayerOrAdminRole,
  betRateLimiter,
  validatePlaceBetMiddleware,
  placeBet
);
router.get(
  "/round/:roundId",
  authMiddleware,
  requirePlayerOrAdminRole,
  getRoundBets
);
router.use(userBetHistoryRouter);

export default router;
