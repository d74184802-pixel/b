import { Router } from "express";
import { z } from "zod";
import type { AuthRequest } from "../middleware/auth.middleware";
import { parityPaused, pauseKey, recordControl } from "../services/parityControl";
import { emitParityChange } from "../socket/socket";
import { prisma } from "../config/prisma";
import { getTimedColorRound, TIMED_COLOR_DURATIONS_MS, type TimedColorGame } from "../services/timedColorSchedule";
import { loadPatternState, readPatternColorAt } from "../services/patternEngine.service";
import { getColorFromNumber } from "../utils/resultEngine";

const router = Router();
const reason = z.string().trim().min(1).max(250);
router.put("/parity/pause", async (req: AuthRequest, res) => {
  const parsed = z.object({ paused: z.boolean(), reason }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({message:"Enter a reason (1–250 characters)"});
  const { paused } = parsed.data;
  await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(17422043)`;
    const before = await parityPaused(tx);
    if (before === paused) return;
    const value = String(paused);
    await tx.appSetting.upsert({where:{key:pauseKey},create:{key:pauseKey,value},update:{value}});
    await recordControl(tx, req.user!.userId, pauseKey, before, paused, parsed.data.reason);
  });
  emitParityChange("control");
  res.sendStatus(204);
});
router.get("/parity/live", async (_req,res) => {
  const round = getTimedColorRound("PARITY", Date.now());
  const [paused,history,unsettled,bets,last] = await Promise.all([
    parityPaused(prisma),
    prisma.auditLog.findMany({where:{action:"PARITY_CONTROL"},orderBy:{createdAt:"desc"},take:20,
      select:{id:true,userId:true,resource:true,metadata:true,createdAt:true}}),
    prisma.timedColorRound.count({where:{game:"PARITY",status:"OPEN",endsAt:{lt:new Date(Date.now()-15000)}}}),
    prisma.bet.groupBy({by:["color","number"],where:{game:"PARITY",roundId:round.id},
      _sum:{amount:true},_count:true}),
    prisma.timedColorRound.findFirst({where:{game:"PARITY",status:"SETTLED"},
      orderBy:{endsAt:"desc"},select:{id:true,resultColor:true,resultNumber:true}}),
  ]);
  res.set("Cache-Control","private, no-store").json({
    id:round.id,locked:round.isLocked,endsAt:round.endsAt,last,paused,unsettled,
    history:history.map(({metadata,...row}) => ({...row,...JSON.parse(metadata ?? "{}")})),
    bets:bets.map(b=>({choice:b.color ?? String(b.number),amount:b._sum.amount ?? 0,count:b._count})),
  });
});
function upcoming(game: TimedColorGame, now: number) {
  return [1, 2, 3].map(offset => getTimedColorRound(game, now + offset * TIMED_COLOR_DURATIONS_MS[game]));
}
router.get("/", async (_req, res) => {
  const now = Date.now();
  const rounds = [...upcoming("PARITY", now), ...upcoming("SAPRE", now)];
  const [stored, pattern] = await Promise.all([
    prisma.timedColorRound.findMany({ where: { id: { in: rounds.map(r => r.id) } } }),
    loadPatternState(),
  ]);
  res.set("Cache-Control", "no-store").json(rounds.map(r => {
    const saved = stored.find(row => row.id === r.id);
    return { id: r.id, game: r.game, startsAt: r.startsAt, number: saved?.resultNumber ?? null,
      color: saved?.resultColor ?? (r.game === "PARITY" ? "" : readPatternColorAt(pattern.family, Number(r.id.split("-")[1]))) };
  }));
});
const digit = z.number().int().min(0).max(9).nullable();
const edit = z.discriminatedUnion("game", [
  z.object({ game: z.literal("PARITY"), id:z.string(), number:digit, expected:digit, reason }),
  z.object({ game: z.literal("SAPRE"), id:z.string(), number:digit }),
]);
router.put("/", async (req: AuthRequest, res) => {
  const parsed = edit.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: "Invalid result" });
  const { game, id, number } = parsed.data;
  const round = upcoming(game, Date.now()).find(r => r.id === id);
  if (!round) return res.status(409).json({ message: "Refresh the upcoming periods" });
  const changed = await prisma.$transaction(async tx => {
    await tx.timedColorRound.createMany({ data: [{ id, game, startsAt: round.startsAt, endsAt: round.endsAt }], skipDuplicates: true });
    const [row] = await tx.$queryRaw<{resultNumber:number|null}[]>`
      SELECT "resultNumber" FROM "TimedColorRound" WHERE id = ${id} AND game = ${game} FOR UPDATE`;
    if (!row || (parsed.data.game === "PARITY" && row.resultNumber !== parsed.data.expected)) return 0;
    const count = await tx.$executeRaw`UPDATE "TimedColorRound"
      SET "resultNumber" = ${number}::integer, "resultColor" = ${number === null ? null : getColorFromNumber(number)}
      WHERE id = ${id} AND status = 'OPEN' AND "startsAt" > clock_timestamp() AT TIME ZONE 'UTC'
      AND NOT EXISTS (SELECT 1 FROM "Bet" WHERE "roundId" = ${id})`;
    if (count && parsed.data.game === "PARITY") {
      await recordControl(tx,req.user!.userId,id,row.resultNumber,number,parsed.data.reason);
    }
    return count;
  });
  if (!changed) return res.status(409).json({ message: "Round locked or changed. Refresh the queue." });
  if (game === "PARITY") emitParityChange("control");
  res.sendStatus(204);
});
export default router;
