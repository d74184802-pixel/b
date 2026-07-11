export const INSTANT_MIN_BET = 10;
export const INSTANT_MAX_BET = 50_000;

export const BOMB_TILE_COUNT = 9;
/** One bomb → up to eight safe picks; ladder ends at 9× on the 8th safe tile. */
export const BOMB_MINE_COUNT = 1;
export const BOMB_MULTIPLIER_LADDER = [1, 2, 3, 4, 5, 6, 7, 9] as const;
export const BOMB_MAX_TARGET_MULTIPLIER = 9;

/** Forced bomb-hit rate (%) by target multiplier selected before the round. */
export const BOMB_LOSS_RATE_BY_TARGET: Record<1 | 2 | 3 | 4 | 5, number> = {
  1: 60,
  2: 70,
  3: 90,
  4: 92,
  5: 93,
};

export function bombLossRateForTarget(targetMultiplier: number): number {
  const tier = Math.min(Math.max(Math.trunc(targetMultiplier), 1), 5) as 1 | 2 | 3 | 4 | 5;
  return BOMB_LOSS_RATE_BY_TARGET[tier];
}

export function bombMultiplierForSafePicks(safePicks: number): number {
  if (safePicks <= 0) {
    return 0;
  }
  const index = Math.min(safePicks, BOMB_MULTIPLIER_LADDER.length) - 1;
  return BOMB_MULTIPLIER_LADDER[index] ?? 0;
}

export const DICE_EXACT_MULTIPLIER = 5;
export const DICE_RANGE_MULTIPLIER = 1.9;

export const PLINKO_MULTIPLIERS = [0.3, 0.5, 1, 1.5, 2, 3, 5] as const;

/** Share of drops that land on a loss bucket (0.3×, 0.5×, 1×) — users see `won: false`. */
export const PLINKO_LOSS_RATE_PERCENT = 70;

/** Which multiplier slot to use within a loss drop [0.3×, 0.5×, 1×]. */
export const PLINKO_LOSS_BUCKET_WEIGHTS = [20, 30, 30] as const;

/** Which multiplier slot to use within a win drop [1.5×, 2×, 3×, 5×]. */
export const PLINKO_WIN_BUCKET_WEIGHTS = [10, 4, 2, 1] as const;

export const PLINKO_LOSS_BUCKET_COUNT = PLINKO_LOSS_BUCKET_WEIGHTS.length;
export const PLINKO_FIRST_WIN_BUCKET_INDEX = PLINKO_LOSS_BUCKET_COUNT;

export const WHEEL_SEGMENTS = [
  { label: "0x", multiplier: 0 },
  { label: "0.5x", multiplier: 0.5 },
  { label: "1x", multiplier: 1 },
  { label: "1.5x", multiplier: 1.5 },
  { label: "2x", multiplier: 2 },
  { label: "2.5x", multiplier: 2.5 },
  { label: "3x", multiplier: 3 },
  { label: "5x", multiplier: 5 },
] as const;

/** Wheel segments used when the Plinko-style loss roll hits (net payout ≤ stake). */
export const WHEEL_LOSS_SEGMENT_INDICES = [0, 1, 2] as const;
export const WHEEL_LOSS_SEGMENT_WEIGHTS = [12, 12, 12] as const;

/** Wheel segments used on a win roll — weights mirror the old 1.5× vs 2×+ split. */
export const WHEEL_WIN_SEGMENT_INDICES = [3, 4, 5, 6, 7] as const;
export const WHEEL_WIN_SEGMENT_WEIGHTS = [12, 8, 8, 8, 8] as const;

/** Shared 52-card model: rank 0 (2) … 12 (A), suit 0-3. */
export const CARD_RANKS = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"] as const;
export const CARD_SUITS = ["♠", "♥", "♦", "♣"] as const;

/** European single-zero roulette (0-36). Edge comes from the zero + win fee. */
export const ROULETTE_SLOT_COUNT = 37;
export const ROULETTE_RED_NUMBERS = [
  1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36,
] as const;
export const ROULETTE_EVEN_MONEY_MULTIPLIER = 2;
export const ROULETTE_STRAIGHT_MULTIPLIER = 36;

export function rouletteColor(slot: number): "green" | "red" | "black" {
  if (slot === 0) return "green";
  return (ROULETTE_RED_NUMBERS as readonly number[]).includes(slot) ? "red" : "black";
}

/** Andar Bahar — near 50/50, slight edge from the multiplier + win fee. */
export const ANDAR_BAHAR_MULTIPLIER = 1.96;

/** Teen Patti — player vs dealer; ties lose. */
export const TEEN_PATTI_MULTIPLIER = 1.96;

/** Horse racing — weighted winner so favourites win more; edge baked into odds. */
export const HORSES = [
  { name: "Thunder", multiplier: 2 },
  { name: "Blaze", multiplier: 3 },
  { name: "Comet", multiplier: 5 },
  { name: "Shadow", multiplier: 8 },
  { name: "Maverick", multiplier: 12 },
] as const;
export const HORSE_WIN_WEIGHTS = [41, 26, 16, 10, 7] as const;

/** Monopoly spin — wheel-style segments; multiplier ≤ 1 counts as a loss. */
export const MONOPOLY_SEGMENTS = [
  { label: "GO 0×", multiplier: 0 },
  { label: "1×", multiplier: 1 },
  { label: "1.5×", multiplier: 1.5 },
  { label: "2×", multiplier: 2 },
  { label: "5×", multiplier: 5 },
  { label: "10×", multiplier: 10 },
] as const;
export const MONOPOLY_LOSS_SEGMENT_INDICES = [0, 1] as const;
export const MONOPOLY_LOSS_SEGMENT_WEIGHTS = [30, 40] as const;
export const MONOPOLY_WIN_SEGMENT_INDICES = [2, 3, 4, 5] as const;
export const MONOPOLY_WIN_SEGMENT_WEIGHTS = [40, 20, 6, 2] as const;
