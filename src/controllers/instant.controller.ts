import { InstantGameType } from "@prisma/client";
import { Response } from "express";
import { prisma } from "../config/prisma";
import type { AuthRequest } from "../middleware/auth.middleware";
import { playBombRound } from "../services/instant/bombRound.service";
import {
  InstantBetError,
  playInstantGame,
} from "../services/instant/instantBet.service";
import {
  andarBaharPlaySchema,
  bombPlaySchema,
  type BombPlayBody,
  dicePlaySchema,
  horseRacingPlaySchema,
  monopolyPlaySchema,
  plinkoPlaySchema,
  roulettePlaySchema,
  teenPattiPlaySchema,
  wheelPlaySchema,
} from "../validators/instant.validator";

const GAME_MAP: Record<string, InstantGameType> = {
  bomb: InstantGameType.BOMB,
  dice: InstantGameType.DICE,
  plinko: InstantGameType.PLINKO,
  wheel: InstantGameType.WHEEL,
  roulette: InstantGameType.ROULETTE,
  "andar-bahar": InstantGameType.ANDAR_BAHAR,
  "teen-patti": InstantGameType.TEEN_PATTI,
  "horse-racing": InstantGameType.HORSE_RACING,
  monopoly: InstantGameType.MONOPOLY,
};

function parseBody(game: InstantGameType, body: unknown) {
  switch (game) {
    case InstantGameType.BOMB:
      return bombPlaySchema.safeParse(body);
    case InstantGameType.DICE:
      return dicePlaySchema.safeParse(body);
    case InstantGameType.PLINKO:
      return plinkoPlaySchema.safeParse(body);
    case InstantGameType.WHEEL:
      return wheelPlaySchema.safeParse(body);
    case InstantGameType.ROULETTE:
      return roulettePlaySchema.safeParse(body);
    case InstantGameType.ANDAR_BAHAR:
      return andarBaharPlaySchema.safeParse(body);
    case InstantGameType.TEEN_PATTI:
      return teenPattiPlaySchema.safeParse(body);
    case InstantGameType.HORSE_RACING:
      return horseRacingPlaySchema.safeParse(body);
    case InstantGameType.MONOPOLY:
      return monopolyPlaySchema.safeParse(body);
    default:
      return { success: false as const, error: { issues: [{ message: "Unsupported game" }] } };
  }
}

export const getInstantHistory = async (req: AuthRequest, res: Response) => {
  const userId = req.user?.userId;
  if (!userId) return res.status(401).json({ message: "Unauthorized" });
  const game = GAME_MAP[String(req.params.game ?? "").toLowerCase()];
  if (!game) return res.status(404).json({ message: "Game not found" });
  try {
    const bets = await prisma.instantBet.findMany({
      where: { userId, game }, orderBy: { createdAt: "desc" }, take: 80,
      select: { id: true, amount: true, choice: true, outcome: true, status: true, payout: true, createdAt: true },
    });
    return res.json({ bets });
  } catch {
    return res.status(500).json({ message: "Could not load bet history" });
  }
};

export const postInstantPlay = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const gameKey = String(req.params.game ?? "").toLowerCase();
    const game = GAME_MAP[gameKey];
    if (!game) {
      return res.status(404).json({ message: "Game not found" });
    }

    const parsed = parseBody(game, req.body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return res.status(400).json({ message: issue?.message ?? "Invalid play payload" });
    }

    if (game === InstantGameType.BOMB) {
      return res.json(await playBombRound(userId, parsed.data as BombPlayBody));
    }

    const result = await playInstantGame({ userId, game, body: parsed.data as never });
    res.json(result);
  } catch (error) {
    if (error instanceof InstantBetError) {
      return res.status(error.statusCode).json({ message: error.message });
    }
    return res.status(500).json({ message: "Server Error" });
  }
};
