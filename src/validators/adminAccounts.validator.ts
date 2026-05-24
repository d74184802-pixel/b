import { z } from "zod";

const roleSchema = z.enum(["USER", "ADMIN", "Agent", "WITHDRAW_AGENT"]);

export const adminUsersQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  role: roleSchema.optional(),
  search: z.string().min(1).optional(),
});

export const adminUserBetsQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const adminWithdrawalsQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(["PENDING", "APPROVED", "REJECTED"]).optional(),
  userId: z.string().min(1).optional(),
  withdrawalAgentId: z.string().min(1).optional(),
});
