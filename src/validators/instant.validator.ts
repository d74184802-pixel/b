import { z } from "zod";
import {
  BOMB_MAX_TARGET_MULTIPLIER,
  INSTANT_MAX_BET,
  INSTANT_MIN_BET,
} from "../utils/instant/instant.constants";

const amountSchema = z.coerce
  .number()
  .finite("Enter a valid amount")
  .min(INSTANT_MIN_BET, `Minimum bet is ${INSTANT_MIN_BET}`)
  .max(INSTANT_MAX_BET, `Maximum bet is ${INSTANT_MAX_BET}`);

const bombTileSchema = z.coerce.number().int().min(0).max(8);

export const bombPlaySchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("start"),
    amount: amountSchema,
    targetMultiplier: z.coerce
      .number()
      .int()
      .min(1, "Target multiplier must be at least 1")
      .max(BOMB_MAX_TARGET_MULTIPLIER, `Target multiplier cannot exceed ${BOMB_MAX_TARGET_MULTIPLIER}`),
  }),
  z.object({ action: z.literal("pick"), roundId: z.string().min(1), tile: bombTileSchema }),
  z.object({ action: z.literal("cashout"), roundId: z.string().min(1) }),
]);

export const dicePlaySchema = z.object({
  amount: amountSchema,
  mode: z.enum(["low", "high", "exact"]),
  value: z.coerce.number().int().min(1).max(6).optional(),
}).superRefine((data, ctx) => {
  if (data.mode === "exact" && data.value === undefined) {
    ctx.addIssue({ code: "custom", message: "Pick a dice number", path: ["value"] });
  }
});

export const plinkoPlaySchema = z.object({
  amount: amountSchema,
});

export const wheelPlaySchema = z.object({
  amount: amountSchema,
});

export const roulettePlaySchema = z
  .object({
    amount: amountSchema,
    bet: z.enum(["red", "black", "odd", "even", "low", "high", "number"]),
    number: z.coerce.number().int().min(0).max(36).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.bet === "number" && data.number === undefined) {
      ctx.addIssue({ code: "custom", message: "Pick a number 0–36", path: ["number"] });
    }
  });

export const andarBaharPlaySchema = z.object({
  amount: amountSchema,
  side: z.enum(["andar", "bahar"]),
});

export const teenPattiPlaySchema = z.object({
  amount: amountSchema,
  bet: z.enum(["player", "dealer"]),
});

export const horseRacingPlaySchema = z.object({
  amount: amountSchema,
  horse: z.coerce.number().int().min(0).max(4),
});

export const monopolyPlaySchema = z.object({
  amount: amountSchema,
});

export type BombPlayBody = z.infer<typeof bombPlaySchema>;
export type DicePlayBody = z.infer<typeof dicePlaySchema>;
export type PlinkoPlayBody = z.infer<typeof plinkoPlaySchema>;
export type WheelPlayBody = z.infer<typeof wheelPlaySchema>;
export type RoulettePlayBody = z.infer<typeof roulettePlaySchema>;
export type AndarBaharPlayBody = z.infer<typeof andarBaharPlaySchema>;
export type TeenPattiPlayBody = z.infer<typeof teenPattiPlaySchema>;
export type HorseRacingPlayBody = z.infer<typeof horseRacingPlaySchema>;
export type MonopolyPlayBody = z.infer<typeof monopolyPlaySchema>;
