import type { Response } from "express";
import type { AuthRequest } from "../middleware/auth.middleware";
import { prisma } from "../config/prisma";
import { z } from "zod";

export async function adminAgentCommissions(req: AuthRequest, res: Response) {
  const query = z.object({
    page: z.coerce.number().int().min(1).max(1000000).default(1),
    search: z.string().trim().max(100).default(""),
  }).safeParse(req.query);
  if (!query.success) return res.status(400).json({ message: "Invalid report filters" });
  const { page, search } = query.data;
  const limit = 20;
  // Older recharge commissions may reference the Agent row instead of its linked User.
  const [report] = await prisma.$queryRaw<object[]>`
    WITH paid AS (
      SELECT COALESCE(a."userId", l."userId") AS owner,
             l.metadata::jsonb->>'source' AS source,
             (l.metadata::jsonb->>'amount')::numeric AS amount
      FROM "AuditLog" l
      LEFT JOIN "Agent" a ON a.id = l."userId"
      WHERE l.action = 'Agent commission'
    ), earnings AS (
      SELECT owner, sum(amount) FILTER (WHERE source = 'Recharge') AS recharge,
             sum(amount) FILTER (WHERE source = 'Withdrawal') AS withdrawal
      FROM paid GROUP BY owner
    ), agents AS (
      SELECT u.id, u.name, u."publicId"
      FROM "User" u
      WHERE u.role IN ('Agent','WITHDRAW_AGENT')
         OR EXISTS (SELECT 1 FROM earnings e WHERE e.owner = u.id)
         OR EXISTS (SELECT 1 FROM "Agent" a WHERE a."userId" = u.id)
      UNION ALL
      SELECT id, name, NULL FROM "Agent" WHERE "userId" IS NULL
    ), matched AS (
      SELECT a.*, COALESCE(e.recharge,0) AS recharge, COALESCE(e.withdrawal,0) AS withdrawal,
             COALESCE(e.recharge,0) + COALESCE(e.withdrawal,0) AS total
      FROM agents a LEFT JOIN earnings e ON e.owner = a.id
      WHERE strpos(lower(a.name), lower(${search})) > 0
         OR strpos(COALESCE(a."publicId"::text,a.id), ${search}) > 0
    ), visible AS (
      SELECT * FROM matched ORDER BY total DESC, id LIMIT ${limit} OFFSET ${(page-1)*limit}
    )
    SELECT count(*)::int AS count, count(*) > ${page*limit} AS more,
           COALESCE(sum(recharge),0)::float8 AS recharge,
           COALESCE(sum(withdrawal),0)::float8 AS withdrawal,
           COALESCE(sum(total),0)::float8 AS total,
           (SELECT COALESCE(json_agg(v ORDER BY v.total DESC, v.id),'[]') FROM visible v) AS entries
    FROM matched`;
  return res.set("Cache-Control", "private, no-store").json(report);
}

export const agentCommissionHistory = (source: "Recharge" | "Withdrawal") =>
  async (req: AuthRequest, res: Response) => {
    const owner = req.user?.userId;
    if (!owner) return res.sendStatus(401);
    const page = z.coerce.number().int().min(1).max(1000000).default(1).safeParse(req.query.page);
    if (!page.success) return res.status(400).json({ message: "Invalid page" });
    const [report] = await prisma.$queryRaw`WITH commissions AS (
      SELECT id, resource AS reference, "createdAt" AS at,
             (metadata::jsonb->>'amount')::numeric AS earned,
             (metadata::jsonb->>'principal')::numeric AS principal
      FROM "AuditLog"
      WHERE "userId" = ${owner} AND action = 'Agent commission'
        AND metadata::jsonb->>'source' = ${source}
    ), visible AS (
      SELECT * FROM commissions ORDER BY at DESC, id DESC LIMIT 10 OFFSET ${(page.data-1)*10}
    )
    SELECT coalesce(sum(earned),0)::float8 AS total, count(*)::int AS count,
      (SELECT coalesce(json_agg(json_build_object('id',id,'reference',reference,
        'at',at AT TIME ZONE 'UTC','earned',earned,'principal',principal) ORDER BY at DESC,id DESC),'[]')
       FROM visible) AS entries FROM commissions` as object[];
    res.set("Cache-Control","private, no-store").json(report);
  };
