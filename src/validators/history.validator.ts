import { z } from "zod";

const betStatusSchema = z.enum(["WIN", "LOSS", "PENDING"]);
const betTypeSchema = z.enum(["COLOR", "NUMBER"]);
const sortOrderSchema = z.enum(["asc", "desc"]);

const isoDateSchema = z
  .string()
  .refine((value) => !Number.isNaN(Date.parse(value)), {
    message: "Invalid date format",
  });

export const userHistoryQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  type: betTypeSchema.optional(),
  status: betStatusSchema.optional(),
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
  sortBy: z.enum(["createdAt", "amount", "winAmount"]).default("createdAt"),
  order: sortOrderSchema.default("desc"),
});

export const adminHistoryQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  userId: z.string().min(1).optional(),
  phone: z.string().min(1).optional(),
  color: z.string().min(1).optional(),
  number: z.coerce.number().int().min(0).max(9).optional(),
  type: betTypeSchema.optional(),
  status: betStatusSchema.optional(),
  roundId: z.string().min(1).optional(),
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
  search: z.string().min(1).optional(),
  sortBy: z
    .enum(["createdAt", "amount", "winAmount", "roundId"])
    .default("createdAt"),
  order: sortOrderSchema.default("desc"),
});

export type UserHistoryQuery = z.infer<typeof userHistoryQuerySchema>;
export type AdminHistoryQuery = z.infer<typeof adminHistoryQuerySchema>;

export const parseQuery = <T extends z.ZodTypeAny>(
  schema: T,
  query: Record<string, unknown>
):
  | { success: true; data: z.infer<T> }
  | { success: false; message: string } => {
  const result = schema.safeParse(query);

  if (!result.success) {
    const firstIssue = result.error.issues[0];
    return {
      success: false,
      message: firstIssue?.message ?? "Invalid query parameters",
    };
  }

  return { success: true, data: result.data };
};

export const buildDateRange = (
  from?: string,
  to?: string
): { gte?: Date; lte?: Date } | undefined => {
  if (!from && !to) {
    return undefined;
  }

  const range: { gte?: Date; lte?: Date } = {};

  if (from) {
    const fromDate = new Date(from);
    fromDate.setHours(0, 0, 0, 0);
    range.gte = fromDate;
  }

  if (to) {
    const toDate = new Date(to);
    toDate.setHours(23, 59, 59, 999);
    range.lte = toDate;
  }

  return range;
};
