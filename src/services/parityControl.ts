import type { Prisma } from "@prisma/client";

export const pauseKey = "parity:paused";
export async function parityPaused(db: Pick<Prisma.TransactionClient, "appSetting">) {
  return (await db.appSetting.findUnique({ where: { key: pauseKey } }))?.value === "true";
}

export async function recordControl(tx: Prisma.TransactionClient, userId: string, resource: string,
  before: boolean | number | null, after: boolean | number | null, reason: string) {
  await tx.auditLog.create({ data: {
    userId, role: "ADMIN", action: "PARITY_CONTROL", resource,
    metadata: JSON.stringify({ before, after, reason }),
  } });
}
