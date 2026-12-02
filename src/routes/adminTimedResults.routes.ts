import { Router } from "express";
import { z } from "zod";
import { prisma } from "../config/prisma";
import { getTimedColorRound, TIMED_COLOR_DURATIONS_MS, type TimedColorGame } from "../services/timedColorSchedule";
import { loadPatternState, readPatternColorAt } from "../services/patternEngine.service";
import { getColorFromNumber } from "../utils/resultEngine";

const router = Router();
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
      color: saved?.resultColor ?? readPatternColorAt(pattern.family, Number(r.id.split("-")[1])) };
  }));
});
const edit = z.object({ game: z.enum(["PARITY","SAPRE"]), id: z.string(), number: z.number().int().min(0).max(9).nullable() });
router.put("/", async (req, res) => {
  const parsed = edit.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: "Invalid result" });
  const { game, id, number } = parsed.data;
  const round = upcoming(game, Date.now()).find(r => r.id === id);
  if (!round) return res.status(409).json({ message: "Refresh the upcoming periods" });
  const changed = await prisma.$transaction(async tx => {
    await tx.timedColorRound.createMany({ data: [{ id, game, startsAt: round.startsAt, endsAt: round.endsAt }], skipDuplicates: true });
    return tx.$executeRaw`UPDATE "TimedColorRound" SET "resultNumber" = ${number}::integer, "resultColor" = ${number === null ? null : getColorFromNumber(number)} WHERE id = ${id} AND status = 'OPEN' AND "startsAt" > clock_timestamp() AT TIME ZONE 'UTC'`;
  });
  if (!changed) return res.status(409).json({ message: "Betting has already opened" });
  res.sendStatus(204);
});
export default router;
