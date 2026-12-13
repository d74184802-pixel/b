import type { Response } from "express";
import type { AuthRequest } from "../middleware/auth.middleware";
import { prisma } from "../config/prisma";
import { z } from "zod";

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
