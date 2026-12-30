import { randomInt } from "node:crypto";
import { emitTimedOrder } from "../socket/socket";
import {
  TIMED_COLOR_LOCK_MS,
  type TimedColorGame,
} from "./timedColorSchedule";

const ENABLED = process.env.TIMED_BOT_BETS_ENABLED !== "false";

const COLORS = [
  "GREEN",
  "GREEN",
  "GREEN",
  "GREEN",
  "RED",
  "RED",
  "RED",
  "RED",
  "VIOLET",
  "VIOLET",
] as const;

// Weighted realistic stakes strictly within ₹50–₹5,000.
const AMOUNTS = [
  50, 50, 50, 50,
  100, 100, 100, 100, 100,
  150, 150, 150,
  200, 200, 200, 200,
  250, 250, 250,
  300, 300, 300,
  500, 500, 500, 500,
  750, 750,
  1000, 1000, 1000,
  1500, 1500,
  2000, 2000,
  2500,
  3000,
  4000,
  5000,
] as const;

const MIN_ORDERS_PER_ROUND = 60;
const MAX_ORDERS_PER_ROUND = 185;
const INITIAL_BURST_MAX = 24;

export interface TimedFeedOrder {
  id: string;
  game: TimedColorGame;
  roundId: string;
  user: string;
  isMe: false;
  amount: number;
  color: string | null;
  number: number | null;
  status: "PENDING";
  createdAt: string;
}

interface RoundFeedState {
  roundId: string;
  startsAtMs: number;
  endsAtMs: number;
  targetCount: number;
  seq: number;
  orders: TimedFeedOrder[];
  timer: NodeJS.Timeout | null;
}

const stateByGame = new Map<TimedColorGame, RoundFeedState>();

function randomUserMask(): string {
  // Matches maskPhone() format used for real users (***NNN).
  const suffix = 100 + randomInt(900);
  return `***${suffix}`;
}

function createFeedOrder(
  game: TimedColorGame,
  state: RoundFeedState,
  timestampMs: number
): TimedFeedOrder {
  const useNumber = randomInt(100) < 22;
  const number = useNumber ? randomInt(10) : null;
  const color = useNumber ? null : COLORS[randomInt(COLORS.length)]!;
  const amount = AMOUNTS[randomInt(AMOUNTS.length)]!;
  const seq = (state.seq += 1);

  return {
    id: `ord-${state.roundId}-${seq}-${timestampMs.toString(36)}`,
    game,
    roundId: state.roundId,
    user: randomUserMask(),
    isMe: false,
    amount,
    color,
    number,
    status: "PENDING",
    createdAt: new Date(timestampMs).toISOString(),
  };
}

function clearTimer(state: RoundFeedState | undefined): void {
  if (state?.timer) {
    clearTimeout(state.timer);
    state.timer = null;
  }
}

function canEmitNow(state: RoundFeedState, nowMs: number): boolean {
  return (
    ENABLED &&
    nowMs >= state.startsAtMs &&
    nowMs < state.endsAtMs - TIMED_COLOR_LOCK_MS &&
    state.orders.length < state.targetCount
  );
}

function scheduleNext(game: TimedColorGame, state: RoundFeedState): void {
  clearTimer(state);
  const current = stateByGame.get(game);
  if (current !== state) return;

  const nowMs = Date.now();
  if (!canEmitNow(state, nowMs)) return;

  const remainingOrders = state.targetCount - state.orders.length;
  const remainingMs = Math.max(
    1_000,
    state.endsAtMs - TIMED_COLOR_LOCK_MS - nowMs
  );
  const avgDelay = Math.max(350, Math.floor(remainingMs / remainingOrders));
  const jitter = Math.max(200, Math.floor(avgDelay * 0.4));
  const delayMs = Math.max(
    300,
    Math.min(2_500, avgDelay - jitter + randomInt(jitter * 2 + 1))
  );

  state.timer = setTimeout(() => {
    state.timer = null;
    if (stateByGame.get(game) !== state) return;

    const tickNow = Date.now();
    if (!canEmitNow(state, tickNow)) return;

    const order = createFeedOrder(game, state, tickNow);
    state.orders.unshift(order);
    if (state.orders.length > MAX_ORDERS_PER_ROUND) {
      state.orders.length = MAX_ORDERS_PER_ROUND;
    }

    emitTimedOrder(order);
    scheduleNext(game, state);
  }, delayMs);

  state.timer.unref?.();
}

/**
 * Ensures the active round for PARITY or SAPRE has an in-memory feed of 60–185
 * realistic orders paced over the betting window (never touching DB or wallets).
 */
export function ensureTimedFeedForRound(
  game: TimedColorGame,
  round: { id: string; startsAt: Date; endsAt: Date }
): void {
  if (!ENABLED) return;

  const existing = stateByGame.get(game);
  if (existing?.roundId === round.id) {
    if (!existing.timer && canEmitNow(existing, Date.now())) {
      scheduleNext(game, existing);
    }
    return;
  }

  clearTimer(existing);

  const startsAtMs = round.startsAt.getTime();
  const endsAtMs = round.endsAt.getTime();
  const nowMs = Date.now();
  const lockAtMs = endsAtMs - TIMED_COLOR_LOCK_MS;
  const targetCount =
    MIN_ORDERS_PER_ROUND +
    randomInt(MAX_ORDERS_PER_ROUND - MIN_ORDERS_PER_ROUND + 1);

  const nextState: RoundFeedState = {
    roundId: round.id,
    startsAtMs,
    endsAtMs,
    targetCount,
    seq: 0,
    orders: [],
    timer: null,
  };

  // Seed initial burst so newly opened pages look immediately active.
  const latestAllowedMs = Math.max(startsAtMs, Math.min(nowMs, lockAtMs));
  const elapsedFraction = Math.max(
    0,
    Math.min(1, (latestAllowedMs - startsAtMs) / Math.max(1, lockAtMs - startsAtMs))
  );
  const initialCount = Math.min(
    targetCount,
    Math.max(
      INITIAL_BURST_MAX,
      Math.floor(targetCount * elapsedFraction)
    )
  );

  const timestamps = Array.from({ length: initialCount }, () => {
    const span = Math.max(0, latestAllowedMs - startsAtMs);
    return startsAtMs + (span > 0 ? randomInt(span + 1) : 0);
  }).sort((a, b) => b - a);

  for (const ts of timestamps) {
    nextState.orders.push(createFeedOrder(game, nextState, ts));
  }

  stateByGame.set(game, nextState);
  if (canEmitNow(nextState, nowMs)) {
    scheduleNext(game, nextState);
  }
}

export function getTimedFeedOrders(
  game: TimedColorGame,
  roundId: string
): TimedFeedOrder[] {
  if (!ENABLED) return [];
  const state = stateByGame.get(game);
  if (!state || state.roundId !== roundId) return [];
  return [...state.orders];
}

export function stopTimedFeed(game?: TimedColorGame): void {
  if (game) {
    clearTimer(stateByGame.get(game));
    stateByGame.delete(game);
    return;
  }
  for (const [key, state] of stateByGame.entries()) {
    clearTimer(state);
    stateByGame.delete(key);
  }
}
