import type { Prisma } from "@prisma/client";
import type { TimedColorGame } from "./timedColorSchedule";

type SettingReader = Pick<Prisma.TransactionClient, "appSetting">;
type AuditWriter = Pick<Prisma.TransactionClient, "auditLog">;

export const timedFollowQueueKey = (game: TimedColorGame): string =>
  `followQueue:${game}`;

export const timedControlAction = (game: TimedColorGame): string =>
  game === "PARITY" ? "PARITY_CONTROL" : "SAPRE_CONTROL";

export async function getTimedFollowQueue(
  db: SettingReader,
  game: TimedColorGame
): Promise<boolean> {
  const row = await db.appSetting.findUnique({
    where: { key: timedFollowQueueKey(game) },
  });
  return row?.value === "true";
}

export async function setTimedFollowQueue(
  tx: SettingReader & Pick<Prisma.TransactionClient, "appSetting">,
  game: TimedColorGame,
  enabled: boolean
): Promise<void> {
  const key = timedFollowQueueKey(game);
  const value = enabled ? "true" : "false";
  await tx.appSetting.upsert({
    where: { key },
    create: { key, value },
    update: { value },
  });
}

export async function recordTimedControl(
  tx: AuditWriter,
  params: {
    game: TimedColorGame;
    userId: string;
    resource: string;
    scope: "CURRENT" | "QUEUE" | "FOLLOW_QUEUE";
    before: boolean | number | null;
    after: boolean | number | null;
    reason: string;
    color?: string | null;
  }
): Promise<void> {
  await tx.auditLog.create({
    data: {
      userId: params.userId,
      role: "ADMIN",
      action: timedControlAction(params.game),
      resource: params.resource,
      metadata: JSON.stringify({
        game: params.game,
        scope: params.scope,
        before: params.before,
        after: params.after,
        color: params.color ?? null,
        reason: params.reason,
      }),
    },
  });
}
