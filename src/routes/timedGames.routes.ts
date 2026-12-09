import { setWalletMovement } from "../services/walletMovement.service";
import { maskPhone } from "../utils/maskPhone";
import { Router } from "express";
import { createHash } from "node:crypto";
import { z } from "zod";
import { prisma } from "../config/prisma";
import { authMiddleware, type AuthRequest } from "../middleware/auth.middleware";
import { betRateLimiter } from "../middleware/rateLimit.middleware";
import { getTimedColorRound, type TimedColorGame } from "../services/timedColorSchedule";
import { outcomeFromNumber, normalizeColor } from "../utils/resultEngine";
import { choosePatternResult, loadPatternState, getPatternString } from "../services/patternEngine.service";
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
  return { ...round, phase: isLocked ? "locked" : "betting" };
}

router.get("/:game", async (req: AuthRequest, res) => {
  const game: TimedColorGame = res.locals.game;
  const round = await current(game);
  const userId = req.user!.userId;
  const [results, orders, everyone, user] = await Promise.all([
    prisma.timedColorRound.findMany({ where: { game, status: "SETTLED" }, orderBy: { endsAt: "desc" }, take: 50 }),
    prisma.bet.findMany({ where: { userId, game }, orderBy: { createdAt: "desc" }, take: 50 }),
    prisma.bet.findMany({ where: { roundId: round.id, game }, select: { user: { select: { phone: true } }, userId: true, id: true, amount: true, color: true, number: true, status: true }, orderBy: { createdAt: "desc" }, take: 50 }),
    prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { balance: true } }),
  ]);
  res.set("Cache-Control", "no-store").json({ round, results, orders, everyone: everyone.map(({ user, userId: owner, ...order }) => ({ ...order, user: maskPhone(user.phone), isMe: owner === userId })), balance: user.balance, now: Date.now() });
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
      const open = await tx.$queryRaw<{id:string}[]>`SELECT id FROM "TimedColorRound" WHERE id = ${roundId} AND game = ${game} AND status = 'OPEN' AND "startsAt" <= clock_timestamp() AT TIME ZONE 'UTC' AND "endsAt" > (clock_timestamp() AT TIME ZONE 'UTC') + interval '5 seconds'`;
      if (!open.length) throw new WalletOperationError("Round is closed");
      await setWalletMovement(tx, `${game}_STAKE`, id);
      const debit = await debitUserBalance(tx, userId, amount);
      const selection = typeof choice === "number" ? { type: "NUMBER" as const, number: choice } : { type: "COLOR" as const, color: choice };
      await tx.bet.create({ data: { id, userId, game, amount, roundId, winningsStake: debit.winningsStake, ...selection } });
    });
    return res.json({ id });
  } catch (error) {
    if (error instanceof WalletOperationError) return res.status(400).json({ message: error.message });
    throw error;
  }
});

async function settle(id: string) {
  const [pattern, reserve] = await Promise.all([loadPatternState(), getMinimumSystemReserve()]);
  await prisma.$transaction(async tx => {
    const claimed = await tx.timedColorRound.updateMany({ where: { id, status: "OPEN", endsAt: { lte: new Date() } }, data: { status: "SETTLED" } });
    if (!claimed.count) return;
    const round = await tx.timedColorRound.findUniqueOrThrow({ where: { id } });
    const walletGame = round.game === "PARITY" ? "parity" : "sapre";
    const history = await tx.timedColorRound.findMany({ where: { game: round.game, status: "SETTLED", resultColor: { not: null }, endsAt: { lt: round.endsAt } }, orderBy: { endsAt: "desc" }, take: 20 });
    const wallet = await tx.systemWallet.findUniqueOrThrow({ where: { id: getSystemWalletId(walletGame) } });
    const bets = await tx.bet.findMany({ where: { roundId: id, status: "PENDING" }, orderBy: { userId: "asc" } });
    const period = Number(id.split("-")[1]);
    const outcome = round.resultNumber !== null ? outcomeFromNumber(round.resultNumber) : choosePatternResult({ family: pattern.family, index: period % getPatternString(pattern.family).length }, history.reverse().map(r => normalizeColor(r.resultColor!)), bets, wallet.balance, reserve);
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
    await tx.timedColorRound.update({ where: { id }, data: { settledAt: new Date(), resultNumber: outcome.number, resultColor: outcome.color } });
  }, { timeout: 120_000 });
}

export function startTimedGames() {
  let running = false;
  async function tick() {
    if (running) return;
    running = true;
    try {
      await Promise.all(games.map(current));
      const due = await prisma.timedColorRound.findMany({ where: { status: "OPEN", endsAt: { lte: new Date() } }, orderBy: { endsAt: "asc" }, take: 20 });
      for (const round of due) await settle(round.id);
    } catch (error) {
      console.error("Timed round worker failed", error);
    } finally { running = false; }
  }
  void tick();
  setInterval(() => void tick(), 3000).unref();
}
export default router;
