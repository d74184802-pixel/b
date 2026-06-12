import { InstantGameType } from "@prisma/client";
import { Response } from "express";
import type { AuthRequest } from "../middleware/auth.middleware";
import { playBombRound } from "../services/instant/bombRound.service";
import {
  InstantBetError,
  playInstantGame,
} from "../services/instant/instantBet.service";
import {
  bombPlaySchema,
  type BombPlayBody,
  dicePlaySchema,
  plinkoPlaySchema,
  wheelPlaySchema,
} from "../validators/instant.validator";

const GAME_MAP: Record<string, InstantGameType> = {
  bomb: InstantGameType.BOMB,
  dice: InstantGameType.DICE,
  plinko: InstantGameType.PLINKO,
  wheel: InstantGameType.WHEEL,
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
    default:
      return { success: false as const, error: { issues: [{ message: "Unsupported game" }] } };
  }
}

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
