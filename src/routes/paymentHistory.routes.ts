import { Router } from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../config/prisma";

export const paymentHistory = Router();
const filters=z.object({kind:z.enum(["Recharge","Withdrawal"]),search:z.string().trim().max(150).default(""),status:z.string().max(40).default(""),page:z.coerce.number().int().min(1).max(1000000).default(1)});
paymentHistory.get("/",async(req,res)=>{
  const parsed=filters.safeParse(req.query);
  if(!parsed.success)return res.status(400).json({message:"Invalid history filters."});
  const {kind,search,status,page}=parsed.data;
  const source=kind==="Recharge"?Prisma.sql`
    SELECT r.id,r."requestId" AS reference,r."transactionId" AS utr,r."userId",a."userId" AS "agentId",a.name AS agent,r.amount,r."balanceAfter",r."paymentUpi" AS payment,r.status::text,r."createdAt"
    FROM "AddMoneyRequest" r JOIN "Agent" a ON a.id=r."agentId"`:Prisma.sql`
    SELECT r.id,r.id AS reference,NULL::text AS utr,r."userId",r."withdrawalAgentId" AS "agentId",a.name AS agent,r.amount,r."balanceAfter",
    concat_ws(' · ',nullif(r."upiId",''),nullif(r."bankName",''),CASE WHEN r."accountNumber"<>'' THEN '••••'||right(r."accountNumber",4) END) AS payment,r.status,r."createdAt"
    FROM "WithdrawalRequest" r LEFT JOIN "User" a ON a.id=r."withdrawalAgentId"`;
  const rows=await prisma.$queryRaw<unknown[]>`SELECT t.*,u.name,u."publicId",a."publicId" AS "agentPublicId" FROM (${source}) t JOIN "User" u ON u.id=t."userId" LEFT JOIN "User" a ON a.id=t."agentId"
    WHERE (${status}='' OR t.status=${status}) AND (${search}='' OR strpos(lower(concat_ws(' ',t.id,t.reference,t.utr,u.name,u."publicId",t.agent,a."publicId",t."userId",t."agentId")),lower(${search}))>0)
    ORDER BY t."createdAt" DESC,t.id DESC LIMIT 31 OFFSET ${(page-1)*30}`;
  res.set("Cache-Control","private, no-store").json({entries:rows.slice(0,30),more:rows.length>30});
});