import { setWalletMovement } from "../services/walletMovement.service";
import { maskPhone } from "../utils/maskPhone";
import { Router } from "express";
import { createHash, randomInt } from "node:crypto";
import { parityPaused } from "../services/parityControl";
import {
  calculateParityReferralTotals,
  recordParityWalletOverride,
  selectParitySettlementOutcome,
} from "../services/paritySettlement.service";
import {
  getTimedFollowQueue,
} from "../services/timedColorControl.service";
import {
  ensureTimedFeedForRound,
  getTimedFeedOrders,
} from "../services/timedFeed.service";
import {
  emitTimedChanged,
  emitTimedResult,
} from "../socket/socket";
import { z } from "zod";
import { prisma } from "../config/prisma";
import { authMiddleware, type AuthRequest } from "../middleware/auth.middleware";
import { betRateLimiter } from "../middleware/rateLimit.middleware";
import { getTimedColorRound, type TimedColorGame } from "../services/timedColorSchedule";
import { defaultNumberForColor, outcomeFromColor, outcomeFromNumber, normalizeColor } from "../utils/resultEngine";
import { choosePatternResult, loadPatternState, getPatternString, readPatternColorAt } from "../services/patternEngine.service";
import { getMinimumSystemReserve } from "../services/riskAnalysis.service";
import { calculateWinAmount } from "../services/betSettlement.service";
import { applyWinFee } from "../utils/winFee";
import { debitUserBalance, returnedWinnings, WalletOperationError } from "../utils/security/wallet";
import { calculatePlatformFee, distributeReferralCommission } from "../services/referralCommission.service";
import { adjustSystemWallet, getSystemWalletId } from "../services/systemWallet.service";

const games: TimedColorGame[] = ["PARITY", "SAPRE"];
const router = Router();
router.use(authMiddleware);
router.param("game", (_req, res, next, value) => {
  if (!games.includes(value)) return res.sendStatus(404);
  res.locals.game = value;
  next();
});

async function current(game: TimedColorGame) {
  const { isLocked, ...round } = getTimedColorRound(game, Date.now());
  await prisma.timedColorRound.createMany({ data: [round], skipDuplicates: true });
  ensureTimedFeedForRound(game, round);
  return { ...round, phase: isLocked ? "locked" : "betting" };
}

router.get("/:game", async (req: AuthRequest, res) => {
  const game: TimedColorGame = res.locals.game;
  const round = await current(game);
  const userId = req.user!.userId;
  const [paused,manual,followQueueResult,results, orders, everyone, user] = await Promise.all([
    game === "PARITY" && parityPaused(prisma),
    prisma.timedColorRound.count({where:{id:round.id,resultNumber:{not:null}}}),
    getTimedFollowQueue(prisma, game),
    prisma.timedColorRound.findMany({ where: { game, status: "SETTLED" }, orderBy: { endsAt: "desc" }, take: 50 }),
    prisma.bet.findMany({ where: { userId, game }, orderBy: { createdAt: "desc" }, take: 50 }),
    prisma.bet.findMany({ where: { roundId: round.id, game }, select: { user: { select: { phone: true } }, userId: true, id: true, amount: true, color: true, number: true, status: true, createdAt: true }, orderBy: [{ createdAt: "desc" }, {id:"desc"}], take: 200 }),
    prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { balance: true } }),
  ]);
  const realEveryone = everyone.map(({ user, userId: owner, createdAt, ...order }) => ({
    ...order,
    user: maskPhone(user.phone),
    isMe: owner === userId,
    createdAt: createdAt.toISOString(),
  }));
  const feedOrders = getTimedFeedOrders(game, round.id).map((order) => ({
    id: order.id,
    amount: order.amount,
    color: order.color,
    number: order.number,
    status: order.status,
    user: order.user,
    isMe: false,
    createdAt: order.createdAt,
  }));
  res.set("Cache-Control", "no-store").json({
    paused,
    manual: Boolean(manual),
    followQueueResult,
    round,
    results,
    lastResult: results[0] ?? null,
    orders,
    everyone: [...realEveryone, ...feedOrders],
    balance: user.balance,
    now: Date.now(),
  });
});

const wager = z.object({
  roundId: z.string().max(64), requestId: z.uuid(),
  amount: z.number().positive().max(1_000_000).multipleOf(0.01),
  choice: z.union([z.enum(["RED", "GREEN", "VIOLET"]), z.number().int().min(0).max(9)]),
});
router.post("/:game/bets", betRateLimiter, async (req: AuthRequest, res) => {
  const parsed = wager.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: "Invalid bet" });
  const game: TimedColorGame = res.locals.game;
  const { amount, requestId, choice, roundId } = parsed.data;
  const userId = req.user!.userId;
  const id = createHash("sha256").update([game, userId, requestId].join(":")).digest("hex");
  try {
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "TimedColorRound" WHERE id = ${roundId} AND game = ${game} FOR UPDATE`;
      const old = await tx.bet.findUnique({ where: { id } });
      if (old) {
        if (old.roundId !== roundId || old.amount !== amount || (old.color ?? old.number) !== choice) throw new WalletOperationError("Order already submitted");
        return;
      }
      if (game === "PARITY") {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(17422043)`;
        if (await parityPaused(tx)) throw new WalletOperationError("Parity betting is paused");
      }
      const open = await tx.$queryRaw<{id:string}[]>`SELECT id FROM "TimedColorRound" WHERE id = ${roundId} AND game = ${game} AND status = 'OPEN' AND "startsAt" <= clock_timestamp() AT TIME ZONE 'UTC' AND "endsAt" > (clock_timestamp() AT TIME ZONE 'UTC') + interval '5 seconds'`;
      if (!open.length) throw new WalletOperationError("Round is closed");
      await setWalletMovement(tx, `${game}_STAKE`, id);
      const debit = await debitUserBalance(tx, userId, amount);
      const selection = typeof choice === "number" ? { type: "NUMBER" as const, number: choice } : { type: "COLOR" as const, color: choice };
      await tx.bet.create({ data: { id, userId, game, amount, roundId, winningsStake: debit.winningsStake, ...selection } });
    });
    emitTimedChanged(game, "bets");
    return res.json({ id });
  } catch (error) {
    if (error instanceof WalletOperationError) return res.status(400).json({ message: error.message });
    throw error;
  }
});

async function ensureAffordableParityDraw(id: string) {
  await prisma.$transaction(async tx => {
    const [round] = await tx.$queryRaw<{ resultNumber: number | null }[]>`
      SELECT "resultNumber" FROM "TimedColorRound"
      WHERE id = ${id} AND game = 'PARITY' AND status = 'OPEN'
      AND "endsAt" <= clock_timestamp() AT TIME ZONE 'UTC'
      FOR UPDATE`;
    if (!round || round.resultNumber === null) return;

    const bets = await tx.bet.findMany({ where: { roundId: id, status: "PENDING" }, orderBy: { userId: "asc" } });
    if (!bets.length) return;

    const walletId = getSystemWalletId("parity");
    const [wallet] = await tx.$queryRaw<{ balance: number }[]>`
      SELECT balance FROM "SystemWallet" WHERE id = ${walletId} FOR UPDATE`;
    if (!wallet) return;

    const totals = await calculateParityReferralTotals(tx, bets);
    const selection = selectParitySettlementOutcome({
      lockedNumber: round.resultNumber,
      bets,
      walletBalance: wallet.balance,
      totalSystemShare: totals.totalSystemShare,
    });
    if (!selection.overridden) return;

    // Persist the changed winning result before payout so retries keep it.
    const updated = await tx.$executeRaw`UPDATE "TimedColorRound"
      SET "resultNumber" = ${selection.selected.number}::integer, "resultColor" = ${selection.selected.color}
      WHERE id = ${id} AND game = 'PARITY' AND status = 'OPEN'
      AND "resultNumber" = ${selection.locked.number}`;
    if (updated) {
      await recordParityWalletOverride(tx, id, wallet.balance, totals, selection);
      console.warn(
        `[PARITY] Overrode locked result ${selection.locked.number} -> ${selection.selected.number} for ${id} due to insufficient wallet funds`
      );
    }
  });
}

async function settle(id: string, game: string) {
  // Commit the draw separately so payout retries cannot redraw the round.
  if (game === "PARITY") {
    const draw = outcomeFromNumber(randomInt(10));
    await prisma.$executeRaw`UPDATE "TimedColorRound"
      SET "resultNumber" = ${draw.number}::integer, "resultColor" = ${draw.color}
      WHERE id = ${id} AND game = 'PARITY' AND status = 'OPEN' AND "resultNumber" IS NULL
      AND "endsAt" <= clock_timestamp() AT TIME ZONE 'UTC'`;
    await ensureAffordableParityDraw(id);
  }
  const patternConfig = game === "SAPRE" ? await Promise.all([loadPatternState(), getMinimumSystemReserve()]) : null;
  const followQueue = game === "SAPRE" ? await getTimedFollowQueue(prisma, "SAPRE") : false;
  let settledOutcome: { number: number; color: string; settledAt: string } | null = null;
  await prisma.$transaction(async tx => {
    const claimed = await tx.timedColorRound.updateMany({ where: { id, status: "OPEN", endsAt: { lte: new Date() } }, data: { status: "SETTLED" } });
    if (!claimed.count) return;
    const round = await tx.timedColorRound.findUniqueOrThrow({ where: { id } });
    const walletGame = round.game === "PARITY" ? "parity" : "sapre";
    const walletId = getSystemWalletId(walletGame);
    const history = await tx.timedColorRound.findMany({ where: { game: round.game, status: "SETTLED", resultColor: { not: null }, endsAt: { lt: round.endsAt } }, orderBy: { endsAt: "desc" }, take: 20 });
    const bets = await tx.bet.findMany({ where: { roundId: id, status: "PENDING" }, orderBy: { userId: "asc" } });
    const wallet =
      round.game === "PARITY" && bets.length > 0
        ? (await tx.$queryRaw<{ balance: number }[]>`SELECT balance FROM "SystemWallet" WHERE id = ${walletId} FOR UPDATE`)[0] ??
          await tx.systemWallet.findUniqueOrThrow({ where: { id: walletId } })
        : await tx.systemWallet.findUniqueOrThrow({ where: { id: walletId } });
    const period = Number(id.split("-")[1]);
    let outcome;
    if (round.resultNumber !== null) {
      if (round.game === "PARITY" && bets.length > 0) {
        const totals = await calculateParityReferralTotals(tx, bets);
        const selection = selectParitySettlementOutcome({
          lockedNumber: round.resultNumber,
          bets,
          walletBalance: wallet.balance,
          totalSystemShare: totals.totalSystemShare,
        });
        if (selection.overridden) {
          await recordParityWalletOverride(tx, id, wallet.balance, totals, selection);
          console.warn(
            `[PARITY] Overrode locked result ${selection.locked.number} -> ${selection.selected.number} for ${id} during settlement due to insufficient wallet funds`
          );
        }
        outcome = selection.outcome;
      } else {
        outcome = outcomeFromNumber(round.resultNumber);
      }
    } else if (patternConfig && round.game === "SAPRE") {
      const [pattern,reserve] = patternConfig;
      if (followQueue) {
        const patternColor = readPatternColorAt(pattern.family, period % getPatternString(pattern.family).length);
        outcome = outcomeFromColor(patternColor, defaultNumberForColor(patternColor));
      } else {
        outcome = choosePatternResult({ family: pattern.family, index: period % getPatternString(pattern.family).length }, history.reverse().map(r => normalizeColor(r.resultColor!)), bets, wallet.balance, reserve);
      }
    } else throw new Error("Awaiting committed draw");
    let delta = 0;
    for (const bet of bets) {
      const { netPayout } = applyWinFee(calculateWinAmount(bet, outcome));
      await tx.bet.update({ where: { id: bet.id }, data: { status: netPayout ? "WIN" : "LOSS", winAmount: netPayout } });
      if (netPayout) {
        await setWalletMovement(tx, `${round.game}_PAYOUT`, bet.id);
        await tx.user.update({
          where: { id: bet.userId },
          data: {
            balance: { increment: netPayout },
            withdrawableWinnings: { increment: returnedWinnings(bet.amount, bet.winningsStake, netPayout) },
          },
        });
      }
      await distributeReferralCommission(tx, bet, walletGame);
      delta += bet.amount - netPayout - calculatePlatformFee(bet.amount);
    }
    await adjustSystemWallet(tx, delta, walletGame);
    const settledAt = new Date();
    await tx.timedColorRound.update({ where: { id }, data: { settledAt, resultNumber: outcome.number, resultColor: outcome.color } });
    settledOutcome = { number: outcome.number, color: outcome.color, settledAt: settledAt.toISOString() };
  }, { timeout: 120_000 });
  if (settledOutcome) {
    const timedGame = game === "SAPRE" ? "SAPRE" : "PARITY";
    const published = settledOutcome as { number: number; color: string; settledAt: string };
    emitTimedResult({
      game: timedGame,
      roundId: id,
      resultNumber: published.number,
      resultColor: published.color,
      settledAt: published.settledAt,
    });
    emitTimedChanged(timedGame, "settlement");
  }
}

export function startTimedGames() {
  let running = false;
  async function tick() {
    if (running) return;
    running = true;
    try {
      await Promise.all(games.map(current));
      // Retry every unpaid round on each pass, including when more than 20 are pending.
      const due = await prisma.timedColorRound.findMany({
        where: { status: "OPEN", endsAt: { lte: new Date() } },
        orderBy: [{ endsAt: "asc" }, { id: "asc" }],
        select: { id: true, game: true },
      });
      for (const round of due) {
        try { await settle(round.id,round.game); }
        catch (error) { console.error("Settlement pending",round.id,error); }
      }
    } catch (error) {
      console.error("Timed round worker failed", error);
    } finally { running = false; }
  }
  void tick();
  setInterval(() => void tick(), 3000).unref();
}
export default router;
