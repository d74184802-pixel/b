import { Request, Response } from "express";
import { getActiveRoundPayload } from "../services/activeRound.service";

export const getCurrentRound = async (_req: Request, res: Response) => {
  try {
    res.json(getActiveRoundPayload());
  } catch {
    res.status(500).json({ message: "Server Error" });
  }
};
