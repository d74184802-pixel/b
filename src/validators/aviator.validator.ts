import { z } from "zod";
import {
  AVIATOR_MAX_AUTO_CASHOUT,
  AVIATOR_MAX_BET,
  AVIATOR_MIN_AUTO_CASHOUT,
  AVIATOR_MIN_BET,
} from "../utils/aviator/aviator.constants";

export const placeAviatorBetSchema = z.object({
  roundId: z.string().trim().min(1, "roundId is required"),
  slot: z.union([z.literal(1), z.literal(2)]),
  amount: z
    .number()
    .finite()
    .min(AVIATOR_MIN_BET, `Minimum bet is ${AVIATOR_MIN_BET}`)
    .max(AVIATOR_MAX_BET, `Maximum bet is ${AVIATOR_MAX_BET}`),
  autoCashOut: z
    .number()
    .finite()
    .min(AVIATOR_MIN_AUTO_CASHOUT)
    .max(AVIATOR_MAX_AUTO_CASHOUT)
    .optional(),
});

export const cashOutAviatorBetSchema = z.object({
  roundId: z.string().trim().min(1, "roundId is required"),
  betId: z.string().trim().min(1, "betId is required"),
});

const aviatorHistoryStatusSchema = z.enum([
  "pending",
  "active",
  "cashed_out",
  "lost",
  "cancelled",
  "WIN",
  "LOSS",
  "PENDING",
]);

export const aviatorHistoryQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  status: aviatorHistoryStatusSchema.optional(),
  crashesLimit: z.coerce.number().int().min(1).max(50).default(20),
});
