import { Router } from "express";
import { BetType } from "@prisma/client";
import { z } from "zod";
import type { AuthRequest } from "../middleware/auth.middleware";
import { parityPaused, pauseKey, recordControl } from "../services/parityControl";
import {
  getTimedFollowQueue,
  recordTimedControl,
  setTimedFollowQueue,
  timedControlAction,
} from "../services/timedColorControl.service";
import {
  calculateParityReferralTotals,
  evaluateAllParityOutcomes,
} from "../services/paritySettlement.service";
import { getSystemWalletId } from "../services/systemWallet.service";
import {
  emitParityChange,
  emitTimedChanged,
  emitTimedQueueUpdated,
} from "../socket/socket";
import { prisma } from "../config/prisma";
import {
  getTimedColorRound,
  TIMED_COLOR_DURATIONS_MS,
  TIMED_COLOR_LOCK_MS,
  type TimedColorGame,
} from "../services/timedColorSchedule";
import { loadPatternState, readPatternColorAt } from "../services/patternEngine.service";
import {
  colorsForOutcomeDisplay,
  defaultNumberForColor,
  getColorFromNumber,
  outcomeFromNumber,
} from "../utils/resultEngine";

const router = Router();
const reason = z.string().trim().min(1).max(250);
const digit = z.number().int().min(0).max(9).nullable();
const timedGames: TimedColorGame[] = ["PARITY", "SAPRE"];

const parseGame = (raw: string | string[] | undefined): TimedColorGame | null => {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value) return null;
  const upper = value.toUpperCase();
  return timedGames.includes(upper as TimedColorGame) ? (upper as TimedColorGame) : null;
};

const walletGameFor = (game: TimedColorGame) =>
  game === "PARITY" ? "parity" : "sapre";

function upcomingSlots(game: TimedColorGame, now: number, count = 5) {
  return Array.from({ length: count }, (_, idx) =>
    getTimedColorRound(game, now + (idx + 1) * TIMED_COLOR_DURATIONS_MS[game])
  );
}

function resolveColorForNumber(
  number: number | null,
  color?: "RED" | "GREEN" | "VIOLET"
): string | null {
  if (number === null) return null;
  const canonical = getColorFromNumber(number);
  // 0 and 5 are VIOLET (dual-color chip in UI); other digits must match canonical color.
  if (color && number !== 0 && number !== 5 && color !== canonical) {
    throw new Error(`Number ${number} does not match color ${color}`);
  }
  return canonical;
}

const currentEditSchema = z.object({
  roundId: z.string().min(1).max(64),
  number: digit,
  color: z.enum(["RED", "GREEN", "VIOLET"]).optional(),
  expected: digit.optional(),
  reason,
});

const queueEditSchema = z.object({
  id: z.string().min(1).max(64),
  number: digit,
  color: z.enum(["RED", "GREEN", "VIOLET"]).optional(),
  expected: digit.optional(),
  reason,
});

const followQueueSchema = z.object({
  enabled: z.boolean(),
  reason: z.string().trim().min(1).max(250).optional(),
});

// Unified Fast Parity–style admin dashboard for PARITY and SAPRE.
router.get("/:game/dashboard", async (req, res) => {
  const game = parseGame(req.params.game);
  if (!game) return res.sendStatus(404);

  const now = Date.now();
  const currentRound = getTimedColorRound(game, now);
  const queueRounds = upcomingSlots(game, now, 5);
  const allIds = [currentRound.id, ...queueRounds.map((r) => r.id)];

  const walletId = getSystemWalletId(walletGameFor(game));
  const auditActions =
    game === "PARITY"
      ? ["PARITY_CONTROL", "PARITY_WALLET_OVERRIDE"]
      : ["SAPRE_CONTROL"];

  const [
    followQueueResult,
    storedRounds,
    pattern,
    recentSettled,
    currentBets,
    walletRow,
    unsettled,
    auditRows,
  ] = await Promise.all([
    getTimedFollowQueue(prisma, game),
    prisma.timedColorRound.findMany({ where: { id: { in: allIds } } }),
    game === "SAPRE" ? loadPatternState() : Promise.resolve(null),
    prisma.timedColorRound.findMany({
      where: { game, status: "SETTLED", resultNumber: { not: null } },
      orderBy: { endsAt: "desc" },
      take: 20,
      select: {
        id: true,
        resultNumber: true,
        resultColor: true,
        settledAt: true,
      },
    }),
    prisma.bet.findMany({
      where: { game, roundId: currentRound.id, status: "PENDING" },
      select: {
        userId: true,
        type: true,
        color: true,
        number: true,
        amount: true,
      },
    }),
    prisma.systemWallet.findUnique({
      where: { id: walletId },
      select: { balance: true },
    }),
    prisma.timedColorRound.count({
      where: {
        game,
        status: "OPEN",
        endsAt: { lt: new Date(now - 15_000) },
      },
    }),
    prisma.auditLog.findMany({
      where: { action: { in: auditActions } },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: {
        id: true,
        action: true,
        userId: true,
        role: true,
        resource: true,
        metadata: true,
        createdAt: true,
      },
    }),
  ]);

  const byId = new Map(storedRounds.map((row) => [row.id, row]));
  const walletBalance = walletRow?.balance ?? 0;

  const totals = {
    RED: 0,
    GREEN: 0,
    VIOLET: 0,
    numbers: Array(10).fill(0) as number[],
    totalCollected: 0,
    totalCount: currentBets.length,
  };
  for (const bet of currentBets) {
    totals.totalCollected += bet.amount;
    if (bet.type === BetType.COLOR && bet.color) {
      const c = bet.color.toUpperCase();
      if (c === "RED") totals.RED += bet.amount;
      else if (c === "GREEN") totals.GREEN += bet.amount;
      else if (c === "VIOLET") totals.VIOLET += bet.amount;
    } else if (
      bet.type === BetType.NUMBER &&
      bet.number !== null &&
      bet.number >= 0 &&
      bet.number <= 9
    ) {
      totals.numbers[bet.number] += bet.amount;
    }
  }

  const refTotals = currentBets.length
    ? await calculateParityReferralTotals(prisma as never, currentBets)
    : { totalStake: 0, totalPlatformFee: 0, totalSystemShare: 0 };

  const outcomes = evaluateAllParityOutcomes({
    bets: currentBets,
    walletBalance,
    totalSystemShare: refTotals.totalSystemShare,
  });

  const affordableOutcomes = outcomes.filter((o) => o.affordable);
  const protectionMode = affordableOutcomes.length === 0;
  const pickPool = protectionMode ? outcomes : affordableOutcomes;
  const recommendedOutcome =
    [...pickPool].sort((left, right) => {
      if (left.winningPayout !== right.winningPayout) {
        return left.winningPayout - right.winningPayout;
      }
      if (left.projectedBalance !== right.projectedBalance) {
        return right.projectedBalance - left.projectedBalance;
      }
      return left.winningBetAmount - right.winningBetAmount;
    })[0] ?? null;

  const savedCurrent = byId.get(currentRound.id);
  const currentPeriod = Number(currentRound.id.split("-")[1]);
  let previewNumber: number | null = savedCurrent?.resultNumber ?? null;
  let previewColor: string | null = savedCurrent?.resultColor ?? null;
  let source: "ADMIN_MANUAL" | "QUEUE_PREVIEW" | "AUTO_CALCULATED" = "AUTO_CALCULATED";

  if (savedCurrent?.resultNumber !== null && savedCurrent?.resultNumber !== undefined) {
    source = "ADMIN_MANUAL";
  } else if (game === "SAPRE" && pattern) {
    const color = readPatternColorAt(pattern.family, currentPeriod);
    if (followQueueResult) {
      previewNumber = defaultNumberForColor(color);
      previewColor = color;
      source = "QUEUE_PREVIEW";
    } else if (recommendedOutcome) {
      previewNumber = recommendedOutcome.number;
      previewColor = recommendedOutcome.color;
      source = "AUTO_CALCULATED";
    } else {
      previewNumber = defaultNumberForColor(color);
      previewColor = color;
      source = "QUEUE_PREVIEW";
    }
  } else if (recommendedOutcome) {
    previewNumber = recommendedOutcome.number;
    previewColor = recommendedOutcome.color;
    source = "AUTO_CALCULATED";
  }

  const upcoming = queueRounds.map((r, index) => {
    const saved = byId.get(r.id);
    const period = Number(r.id.split("-")[1]);
    if (saved?.resultNumber !== null && saved?.resultNumber !== undefined) {
      const outcome = outcomeFromNumber(saved.resultNumber);
      return {
        id: r.id,
        slot: index + 2,
        startsAt: r.startsAt.toISOString(),
        endsAt: r.endsAt.toISOString(),
        resultNumber: outcome.number,
        resultColor: outcome.color,
        colors: colorsForOutcomeDisplay(outcome),
        manual: true,
      };
    }

    if (game === "SAPRE" && pattern) {
      const color = readPatternColorAt(pattern.family, period);
      const num = defaultNumberForColor(color);
      return {
        id: r.id,
        slot: index + 2,
        startsAt: r.startsAt.toISOString(),
        endsAt: r.endsAt.toISOString(),
        resultNumber: num,
        resultColor: color,
        colors: colorsForOutcomeDisplay({ number: num, color }),
        manual: false,
      };
    }

    return {
      id: r.id,
      slot: index + 2,
      startsAt: r.startsAt.toISOString(),
      endsAt: r.endsAt.toISOString(),
      resultNumber: null,
      resultColor: "",
      colors: [] as string[],
      manual: false,
    };
  });

  const recentResults = recentSettled
    .filter((row) => row.resultNumber !== null)
    .map((row) => {
      const outcome = outcomeFromNumber(row.resultNumber!);
      return {
        id: row.id,
        resultNumber: outcome.number,
        resultColor: outcome.color,
        colors: colorsForOutcomeDisplay(outcome),
        settledAt: row.settledAt ? row.settledAt.toISOString() : null,
      };
    });

  const auditHistory = auditRows.map(({ metadata, ...row }) => {
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(metadata ?? "{}") as Record<string, unknown>;
    } catch {
      parsed = {};
    }
    return {
      id: row.id,
      action: row.action,
      resource: row.resource ?? "",
      userId: row.userId,
      role: row.role,
      createdAt: row.createdAt.toISOString(),
      before: (parsed.before as number | boolean | null) ?? null,
      after: (parsed.after as number | boolean | null) ?? null,
      reason: typeof parsed.reason === "string" ? parsed.reason : "",
      scope: typeof parsed.scope === "string" ? parsed.scope : undefined,
    };
  });

  res.set("Cache-Control", "private, no-store").json({
    game,
    now,
    lockSeconds: Math.floor(TIMED_COLOR_LOCK_MS / 1000),
    durationMs: TIMED_COLOR_DURATIONS_MS[game],
    followQueueResult,
    protectionMode,
    walletBalance,
    unsettled,
    round: {
      id: currentRound.id,
      startsAt: currentRound.startsAt.toISOString(),
      endsAt: currentRound.endsAt.toISOString(),
      isLocked: currentRound.isLocked,
      phase: currentRound.isLocked ? "locked" : "betting",
      resultNumber: previewNumber,
      resultColor: previewColor,
      colors:
        previewNumber !== null && previewColor
          ? colorsForOutcomeDisplay({
              number: previewNumber,
              color: getColorFromNumber(previewNumber),
            })
          : [],
      source,
    },
    lastPublished: recentResults[0] ?? null,
    recentResults,
    upcoming,
    betTotals: totals,
    outcomes,
    recommendedOutcome,
    auditHistory,
  });
});

// Select or correct the CURRENT round result before the final 5 seconds.
router.put("/:game/current", async (req: AuthRequest, res) => {
  const game = parseGame(req.params.game);
  if (!game) return res.sendStatus(404);

  const parsed = currentEditSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ message: "Enter a valid number/color and reason (1–250 characters)" });
  }

  const now = Date.now();
  const active = getTimedColorRound(game, now);
  if (parsed.data.roundId !== active.id) {
    return res.status(409).json({ message: "Round changed. Refresh before saving." });
  }
  if (active.isLocked) {
    return res.status(409).json({ message: "Result editing is locked in the final 5 seconds." });
  }

  let resolvedColor: string | null;
  try {
    resolvedColor = resolveColorForNumber(parsed.data.number, parsed.data.color);
  } catch (error) {
    return res.status(400).json({
      message: error instanceof Error ? error.message : "Color does not match number",
    });
  }

  const changed = await prisma.$transaction(async (tx) => {
    await tx.timedColorRound.createMany({
      data: [
        {
          id: active.id,
          game,
          startsAt: active.startsAt,
          endsAt: active.endsAt,
        },
      ],
      skipDuplicates: true,
    });
    const [row] = await tx.$queryRaw<{ resultNumber: number | null }[]>`
      SELECT "resultNumber" FROM "TimedColorRound"
      WHERE id = ${active.id} AND game = ${game} FOR UPDATE`;
    if (!row) return 0;
    if (
      parsed.data.expected !== undefined &&
      row.resultNumber !== parsed.data.expected
    ) {
      return 0;
    }

    const count = await tx.$executeRaw`UPDATE "TimedColorRound"
      SET "resultNumber" = ${parsed.data.number}::integer, "resultColor" = ${resolvedColor}
      WHERE id = ${active.id} AND game = ${game} AND status = 'OPEN'
      AND "endsAt" > (clock_timestamp() AT TIME ZONE 'UTC') + interval '5 seconds'`;
    if (count) {
      await recordTimedControl(tx, {
        game,
        userId: req.user!.userId,
        resource: active.id,
        scope: "CURRENT",
        before: row.resultNumber,
        after: parsed.data.number,
        color: resolvedColor,
        reason: parsed.data.reason,
      });
    }
    return count;
  });

  if (!changed) {
    return res.status(409).json({
      message: "Round locked (final 5 seconds) or changed by another operator. Refresh and retry.",
    });
  }

  let safe = true;
  let warning: string | null = null;
  let remainingBalance: number | undefined;

  if (parsed.data.number !== null) {
    const walletId = getSystemWalletId(walletGameFor(game));
    const [bets, wallet] = await Promise.all([
      prisma.bet.findMany({
        where: { game, roundId: active.id, status: "PENDING" },
        select: {
          userId: true,
          type: true,
          color: true,
          number: true,
          amount: true,
        },
      }),
      prisma.systemWallet.findUnique({
        where: { id: walletId },
        select: { balance: true },
      }),
    ]);
    if (bets.length > 0) {
      const refTotals = await calculateParityReferralTotals(prisma as never, bets);
      const outcomeEval = evaluateAllParityOutcomes({
        bets,
        walletBalance: wallet?.balance ?? 0,
        totalSystemShare: refTotals.totalSystemShare,
      }).find((item) => item.number === parsed.data.number);
      if (outcomeEval) {
        safe = outcomeEval.affordable;
        remainingBalance = outcomeEval.projectedBalance;
        if (!safe) {
          warning =
            "Insufficient game wallet balance for this outcome. If unpaid at settlement, house protection may adjust it.";
        }
      }
    }
  }

  emitTimedChanged(game, "control");
  emitTimedQueueUpdated(game);

  return res.json({
    ok: true,
    safe,
    warning,
    remainingBalance,
    round: {
      id: active.id,
      number: parsed.data.number,
      color: resolvedColor,
      colors:
        parsed.data.number !== null
          ? colorsForOutcomeDisplay(outcomeFromNumber(parsed.data.number))
          : [],
    },
  });
});

// Edit an upcoming queued round (slots 2–6).
router.put("/:game/queue", async (req: AuthRequest, res) => {
  const game = parseGame(req.params.game);
  if (!game) return res.sendStatus(404);

  const parsed = queueEditSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ message: "Enter a valid queued result and reason (1–250 characters)" });
  }

  const target = upcomingSlots(game, Date.now(), 5).find((r) => r.id === parsed.data.id);
  if (!target) {
    return res.status(409).json({ message: "Refresh the upcoming queue periods" });
  }

  let resolvedColor: string | null;
  try {
    resolvedColor = resolveColorForNumber(parsed.data.number, parsed.data.color);
  } catch (error) {
    return res.status(400).json({
      message: error instanceof Error ? error.message : "Color does not match number",
    });
  }

  const changed = await prisma.$transaction(async (tx) => {
    await tx.timedColorRound.createMany({
      data: [{ id: target.id, game, startsAt: target.startsAt, endsAt: target.endsAt }],
      skipDuplicates: true,
    });
    const [row] = await tx.$queryRaw<{ resultNumber: number | null }[]>`
      SELECT "resultNumber" FROM "TimedColorRound"
      WHERE id = ${target.id} AND game = ${game} FOR UPDATE`;
    if (!row) return 0;
    if (
      parsed.data.expected !== undefined &&
      row.resultNumber !== parsed.data.expected
    ) {
      return 0;
    }

    const count = await tx.$executeRaw`UPDATE "TimedColorRound"
      SET "resultNumber" = ${parsed.data.number}::integer, "resultColor" = ${resolvedColor}
      WHERE id = ${target.id} AND status = 'OPEN' AND "startsAt" > clock_timestamp() AT TIME ZONE 'UTC'`;
    if (count) {
      await recordTimedControl(tx, {
        game,
        userId: req.user!.userId,
        resource: target.id,
        scope: "QUEUE",
        before: row.resultNumber,
        after: parsed.data.number,
        color: resolvedColor,
        reason: parsed.data.reason,
      });
    }
    return count;
  });

  if (!changed) {
    return res.status(409).json({ message: "Round locked or changed. Refresh the queue." });
  }

  emitTimedChanged(game, "control");
  emitTimedQueueUpdated(game);
  return res.json({ ok: true, id: target.id, number: parsed.data.number, color: resolvedColor });
});

// Toggle Follow Queue per game (PARITY or SAPRE).
router.put("/:game/follow-queue", async (req: AuthRequest, res) => {
  const game = parseGame(req.params.game);
  if (!game) return res.sendStatus(404);

  const parsed = followQueueSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ message: "enabled must be a boolean" });
  }

  const { enabled } = parsed.data;
  const auditReason =
    parsed.data.reason ??
    (enabled ? "Follow Queue enabled" : "Follow Queue disabled");

  await prisma.$transaction(async (tx) => {
    const before = await getTimedFollowQueue(tx, game);
    await setTimedFollowQueue(tx, game, enabled);
    if (before !== enabled) {
      await recordTimedControl(tx, {
        game,
        userId: req.user!.userId,
        resource: `followQueue:${game}`,
        scope: "FOLLOW_QUEUE",
        before,
        after: enabled,
        reason: auditReason,
      });
    }
  });

  emitTimedChanged(game, "control");
  emitTimedQueueUpdated(game);

  return res.json({
    game,
    followQueueResult: enabled,
    action: timedControlAction(game),
    message: enabled
      ? "Follow Queue enabled — results follow the configured queue."
      : "Follow Queue disabled — system will calculate results.",
  });
});

// --- Legacy endpoints retained for backwards compatibility ---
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
  emitTimedChanged(game, "control");
  emitTimedQueueUpdated(game);
  res.sendStatus(204);
});
export default router;
