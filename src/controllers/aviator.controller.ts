import { emitAviatorOrder } from "../socket/aviatorSocket";
import { Response } from "express";
import type { AuthRequest } from "../middleware/auth.middleware";
import {
  AviatorBetError,
  cashOutAviatorBet,
  getAviatorHistory as fetchAviatorHistory,
  placeAviatorBet,
} from "../services/aviator/aviatorBet.service";
import { notifyAviatorCashout } from "../services/aviator/aviatorLoop.service";
import { buildAviatorGameState } from "../services/aviator/aviatorState.service";
import {
  aviatorHistoryQuerySchema,
  cashOutAviatorBetSchema,
  placeAviatorBetSchema,
} from "../validators/aviator.validator";

export const getAviatorState = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.userId;

    if (!userId) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const state = await buildAviatorGameState(userId);
    res.json(state);
  } catch {
    res.status(500).json({ message: "Server Error" });
  }
};

export const postAviatorBet = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.userId;

    if (!userId) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const parsed = placeAviatorBetSchema.safeParse(req.body);

    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return res.status(400).json({
        message: issue?.message ?? "Invalid bet payload",
      });
    }

    const result = await placeAviatorBet({
      userId,
      ...parsed.data,
    });

    try {
      emitAviatorOrder(result.bet, result.maskedPlayer);
    } catch (error) {
      console.error("Could not broadcast confirmed Aviator order", error);
    }

    res.json({
      bet: result.bet,
      updatedBalance: result.updatedBalance,
    });
  } catch (error) {
    if (error instanceof AviatorBetError) {
      return res.status(error.statusCode).json({ message: error.message });
    }

    res.status(500).json({ message: "Server Error" });
  }
};

export const postAviatorCashout = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.userId;

    if (!userId) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const parsed = cashOutAviatorBetSchema.safeParse(req.body);

    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return res.status(400).json({
        message: issue?.message ?? "Invalid cashout payload",
      });
    }

    const result = await cashOutAviatorBet({
      userId,
      ...parsed.data,
    });

    notifyAviatorCashout({
      userId,
      bet: result.bet,
      updatedBalance: result.updatedBalance,
      publicCashout: result.publicCashout,
      winAmount: result.bet.payout,
    });

    res.json({
      bet: result.bet,
      multiplier: result.multiplier,
      updatedBalance: result.updatedBalance,
    });
  } catch (error) {
    if (error instanceof AviatorBetError) {
      return res.status(error.statusCode).json({ message: error.message });
    }

    res.status(500).json({ message: "Server Error" });
  }
};

export const getAviatorHistory = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.userId;

    if (!userId) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const parsed = aviatorHistoryQuerySchema.safeParse(req.query);

    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return res.status(400).json({
        message: issue?.message ?? "Invalid query parameters",
      });
    }

    const history = await fetchAviatorHistory({
      userId,
      page: parsed.data.page,
      limit: parsed.data.limit,
      status: parsed.data.status,
      crashesLimit: parsed.data.crashesLimit,
    });

    res.json(history);
  } catch {
    res.status(500).json({ message: "Server Error" });
  }
};
