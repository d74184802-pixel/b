import { BetType } from "@prisma/client";
import {
  getActiveRoundId,
  getCurrentTimer,
  getRoundPhase,
  LOCK_BEFORE_END_SECONDS,
} from "./activeRound.service";
import type { PublicRoundBet } from "./roundBetsFeed.service";
import { emitRoundBetPlaced } from "../socket/socket";

const BOT_BETS_ENABLED = process.env.BOT_BETS_ENABLED !== "false";

const BOT_MASKS = [
  "***732",
  "***098",
  "***421",
  "***556",
  "***811",
  "***204",
  "***619",
  "***337",
  "***885",
  "***142",
  "***271",
  "***903",
];

const BOT_COLORS = ["RED", "GREEN", "VIOLET"] as const;
const BOT_AMOUNTS = [
  50, 100, 150, 200, 250, 300, 500, 750, 1000, 1500, 2000, 2500, 3000, 4000, 5000,
];

const MIN_BOTS_PER_ROUND = 8;
const MAX_BOTS_PER_ROUND = 16;

const botBetsByRound = new Map<string, PublicRoundBet[]>();
const usedMasksByRound = new Map<string, Set<string>>();
const scheduledTimeouts = new Set<NodeJS.Timeout>();

let activeBotRoundId: string | null = null;

const clearScheduledTimeouts = (): void => {
  for (const timeout of scheduledTimeouts) {
    clearTimeout(timeout);
  }

  scheduledTimeouts.clear();
};

const canPlaceBotBet = (): boolean => {
  if (!BOT_BETS_ENABLED) {
    return false;
  }

  if (getRoundPhase() !== "betting") {
    return false;
  }

  return getCurrentTimer() > LOCK_BEFORE_END_SECONDS;
};

const pickMask = (roundId: string): string => {
  const used = usedMasksByRound.get(roundId) ?? new Set<string>();
  const available = BOT_MASKS.filter((mask) => !used.has(mask));

  const pool = available.length > 0 ? available : BOT_MASKS;
  const mask = pool[Math.floor(Math.random() * pool.length)] ?? "***000";

  used.add(mask);
  usedMasksByRound.set(roundId, used);

  return mask;
};

const createBotBet = (roundId: string): PublicRoundBet => {
  const useNumber = Math.random() < 0.18;
  const number = useNumber ? Math.floor(Math.random() * 10) : null;
  const color = useNumber
    ? null
    : BOT_COLORS[Math.floor(Math.random() * BOT_COLORS.length)];
  const amount =
    BOT_AMOUNTS[Math.floor(Math.random() * BOT_AMOUNTS.length)] ?? 10;
  const mask = pickMask(roundId);
  const slot = mask.slice(-3);

  return {
    id: `bot-${roundId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    roundId,
    userId: `bot-${slot}`,
    isMe: false,
    isBot: true,
    user: mask,
    type: useNumber ? BetType.NUMBER : BetType.COLOR,
    color,
    number,
    amount,
    createdAt: new Date().toISOString(),
  };
};

const storeAndEmitBotBet = (bet: PublicRoundBet): void => {
  const existing = botBetsByRound.get(bet.roundId) ?? [];
  botBetsByRound.set(bet.roundId, [bet, ...existing].slice(0, MAX_BOTS_PER_ROUND));
  emitRoundBetPlaced(bet);
};

const scheduleNextBotBet = (roundId: string, delayMs: number): void => {
  const timeout = setTimeout(() => {
    scheduledTimeouts.delete(timeout);

    if (activeBotRoundId !== roundId || !canPlaceBotBet()) {
      return;
    }

    const currentCount = botBetsByRound.get(roundId)?.length ?? 0;

    if (currentCount >= MAX_BOTS_PER_ROUND) {
      return;
    }

    const bet = createBotBet(roundId);
    storeAndEmitBotBet(bet);

    const nextCount = currentCount + 1;

    if (nextCount < MAX_BOTS_PER_ROUND && canPlaceBotBet()) {
      const nextDelay = 1200 + Math.floor(Math.random() * 2200);
      scheduleNextBotBet(roundId, nextDelay);
    }
  }, delayMs);

  scheduledTimeouts.add(timeout);
};

export const getBotBetsForRound = (roundId: string): PublicRoundBet[] => {
  return [...(botBetsByRound.get(roundId) ?? [])].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
};

export const clearBotBetsExcept = (roundId: string): void => {
  for (const key of botBetsByRound.keys()) {
    if (key !== roundId) {
      botBetsByRound.delete(key);
      usedMasksByRound.delete(key);
    }
  }
};

export const stopBotBetting = (): void => {
  clearScheduledTimeouts();
  activeBotRoundId = null;
};

export const startBotBettingForRound = (roundId: string): void => {
  if (!BOT_BETS_ENABLED || !roundId) {
    return;
  }

  stopBotBetting();
  activeBotRoundId = roundId;
  clearBotBetsExcept(roundId);

  if (!canPlaceBotBet()) {
    return;
  }

  const initialBurst = Math.min(3, MIN_BOTS_PER_ROUND);

  for (let index = 0; index < initialBurst; index += 1) {
    scheduleNextBotBet(roundId, 400 + index * 700);
  }

  const remaining = MIN_BOTS_PER_ROUND - initialBurst;

  if (remaining > 0) {
    scheduleNextBotBet(roundId, 1800);
  }
};

export const onNewBettingRound = (roundId?: string): void => {
  const id = roundId ?? getActiveRoundId();

  if (!id) {
    return;
  }

  startBotBettingForRound(id);
};

export const initializeBotBets = (): void => {
  onNewBettingRound(getActiveRoundId());
};
