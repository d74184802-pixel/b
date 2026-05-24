import { Router } from "express";
import {
  getAdminBetHistory,
  getUserBetHistory,
} from "../controllers/history.controller";
import { authMiddleware } from "../middleware/auth.middleware";
export const userBetHistoryRouter = Router();

userBetHistoryRouter.get("/history", authMiddleware, getUserBetHistory);

export const adminBetHistoryRouter = Router();

adminBetHistoryRouter.get("/bets", getAdminBetHistory);
