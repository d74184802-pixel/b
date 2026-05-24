import { BetType } from "@prisma/client";
import { z } from "zod";

export const placeBetSchema = z.object({
  type: z.nativeEnum(BetType),
  color: z.string().optional(),
  number: z.coerce.number().int().min(0).max(9).optional(),
  amount: z.coerce
    .number()
    .positive("Bet amount must be greater than 0")
    .max(1_000_000),
});

export type SecurePlaceBetBody = z.infer<typeof placeBetSchema>;
