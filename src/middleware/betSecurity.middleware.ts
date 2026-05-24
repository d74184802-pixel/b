import { Response, NextFunction } from "express";
import { BetType } from "@prisma/client";
import { getActiveRoundId, getCurrentTimer } from "../services/activeRound.service";
import { placeBetSchema } from "../validators/bet.validator";
import type { AuthRequest } from "./auth.middleware";

const LOCK_BEFORE_END_SECONDS = 5;

export const validatePlaceBetMiddleware = (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  const parsed = placeBetSchema.safeParse(req.body);

  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return res.status(400).json({
      message: issue?.message ?? "Invalid bet payload",
    });
  }

  const { type, color, number } = parsed.data;

  if (type === BetType.COLOR && !color) {
    return res.status(400).json({ message: "Color is required for COLOR bets" });
  }

  if (type === BetType.NUMBER && number === undefined) {
    return res.status(400).json({ message: "Number is required for NUMBER bets" });
  }

  if (getCurrentTimer() <= LOCK_BEFORE_END_SECONDS) {
    return res.status(400).json({
      message: "Betting is locked for this round",
    });
  }

  const roundId = getActiveRoundId();

  if (!roundId) {
    return res.status(400).json({ message: "No active round" });
  }

  req.secureBet = {
    ...parsed.data,
    roundId,
  };

  next();
};
