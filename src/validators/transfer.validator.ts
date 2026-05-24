import { z } from "zod";

const roleSchema = z.enum(["USER", "ADMIN", "Agent"]);

export const createTransferSchema = z.object({
  fromUserId: z.string().min(1, "fromUserId is required"),
  toUserId: z.string().min(1, "toUserId is required"),
  amount: z.coerce.number().positive("amount must be greater than 0"),
  note: z.string().max(200).optional(),
});

export const transferHistoryQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const transferAccessRuleSchema = z.object({
  performerRole: roleSchema,
  fromRole: roleSchema,
  toRole: roleSchema,
  allowed: z.boolean(),
});

export const updateTransferRulesSchema = z.object({
  rules: z.array(transferAccessRuleSchema).length(27),
});

export type CreateTransferInput = z.infer<typeof createTransferSchema>;
