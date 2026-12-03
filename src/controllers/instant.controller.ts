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

export const getEveryoneOrders = async (req: AuthRequest, res: Response) => {
  const userId = req.user?.userId;
  if (!userId) return res.sendStatus(401);
  const key = String(req.params.game);
  res.set("Cache-Control", "private, no-store");
  const player = (bet: {userId: string; user: {phone: string}}) => ({
    user: "***" + bet.user.phone.slice(-3), isMe: bet.userId === userId,
  });
  try {
    const common = { id: true, amount: true, userId: true, user: { select: { phone: true } } } as const;
    if (key === "aviator") {
      const roundId = req.query.roundId;
      if (typeof roundId !== "string" || !roundId) return res.sendStatus(400);
      const bets = await prisma.aviatorBet.findMany({
        where: { roundId }, orderBy: [{ placedAt: "desc" }, { id: "desc" }], take: 50,
        select: { ...common, slot: true, cashOutMultiplier: true },
      });
      return res.json({ bets: bets.map(b => ({
        id: b.id, amount: b.amount, slot: b.slot, multiplier: b.cashOutMultiplier, ...player(b),
      })) });
    }
    if (!Object.prototype.hasOwnProperty.call(GAME_MAP, key)) return res.sendStatus(404);
    const bets = await prisma.instantBet.findMany({
      where: { game: GAME_MAP[key] }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 50,
      select: { ...common, choice: true, outcome: true },
    });
    return res.json({ bets: bets.map(b => {
      const outcome = b.outcome as Record<string, unknown> | null;
      const choice = b.choice as Record<string, unknown> | null;
      const pick = (obj: Record<string, unknown> | null, keys: string[]) =>
        Object.fromEntries(keys.filter(k => typeof obj?.[k] === "number" || typeof obj?.[k] === "string").map(k => [k, obj?.[k]]));
      return { id: b.id, amount: b.amount, ...player(b),
        choice: pick(choice, ["mode", "value", "targetMultiplier", "bet", "number", "side", "horse"]),
        outcome: pick(outcome, ["multiplier", "segment", "slot"]),
      };
    }) });
  } catch {
    return res.status(500).json({ message: "Could not load orders" });
  }
};
