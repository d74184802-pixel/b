import { randomInt } from "crypto";
import {
  bombLossRateForTarget,
  bombMultiplierForSafePicks,
  BOMB_MINE_COUNT,
  BOMB_TILE_COUNT,
  DICE_EXACT_MULTIPLIER,
  DICE_RANGE_MULTIPLIER,
  PLINKO_FIRST_WIN_BUCKET_INDEX,
  PLINKO_LOSS_BUCKET_WEIGHTS,
  PLINKO_LOSS_RATE_PERCENT,
  PLINKO_MULTIPLIERS,
  PLINKO_WIN_BUCKET_WEIGHTS,
  WHEEL_LOSS_SEGMENT_INDICES,
  WHEEL_LOSS_SEGMENT_WEIGHTS,
  WHEEL_SEGMENTS,
  WHEEL_WIN_SEGMENT_INDICES,
  WHEEL_WIN_SEGMENT_WEIGHTS,
} from "./instant.constants";

function pickUniqueInts(count: number, max: number): number[] {
  const picked = new Set<number>();
  while (picked.size < count) {
    picked.add(randomInt(0, max));
  }
  return [...picked];
}

function weightedIndex(weights: readonly number[]): number {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let roll = randomInt(0, total);
  for (let index = 0; index < weights.length; index += 1) {
    roll -= weights[index]!;
    if (roll < 0) {
      return index;
    }
  }
  return weights.length - 1;
}

export type DiceChoice = { mode: "low" | "high" | "exact"; value?: number };
export type PlinkoChoice = Record<string, never>;
export type WheelChoice = Record<string, never>;

export function pickBombMines(): number[] {
  return pickUniqueInts(BOMB_MINE_COUNT, BOMB_TILE_COUNT);
}

function pickBombMineRelocate(excludeTiles: ReadonlySet<number>): number[] {
  const candidates: number[] = [];
  for (let tile = 0; tile < BOMB_TILE_COUNT; tile += 1) {
    if (!excludeTiles.has(tile)) {
      candidates.push(tile);
    }
  }
  if (candidates.length === 0) {
    return pickBombMines();
  }
  return [candidates[randomInt(0, candidates.length)]!];
}

/** Resolves a bomb tile pick with weighted house loss rate. */
export function resolveBombPick(input: {
  tile: number;
  mines: number[];
  picks: number[];
  targetMultiplier: number;
}): {
  hitMine: boolean;
  mines: number[];
  picks: number[];
  multiplier: number;
} {
  const { tile, mines, picks, targetMultiplier } = input;
  const nextPicks = [...picks, tile];
  const forceLoss = randomInt(0, 100) < bombLossRateForTarget(targetMultiplier);

  if (forceLoss) {
    return {
      hitMine: true,
      mines: [tile],
      picks: nextPicks,
      multiplier: 0,
    };
  }

  let nextMines = mines;
  if (mines.includes(tile)) {
    const blocked = new Set([...picks, tile]);
    nextMines = pickBombMineRelocate(blocked);
  }

  const safePicks = nextPicks.filter((t) => !nextMines.includes(t)).length;

  return {
    hitMine: false,
    mines: nextMines,
    picks: nextPicks,
    multiplier: bombMultiplierForSafePicks(safePicks),
  };
}

function rollDiceLoss(choice: DiceChoice): number {
  if (choice.mode === "low") {
    return randomInt(4, 7);
  }
  if (choice.mode === "high") {
    return randomInt(1, 4);
  }

  const exact = choice.value ?? 1;
  const losingFaces = [1, 2, 3, 4, 5, 6].filter((face) => face !== exact);
  return losingFaces[randomInt(0, losingFaces.length)]!;
}

function rollDiceWin(choice: DiceChoice): number {
  if (choice.mode === "low") {
    return randomInt(1, 4);
  }
  if (choice.mode === "high") {
    return randomInt(4, 7);
  }

  return choice.value ?? randomInt(1, 7);
}

export function resolveDice(choice: DiceChoice) {
  const forceLoss = randomInt(0, 100) < PLINKO_LOSS_RATE_PERCENT;

  if (forceLoss) {
    return {
      roll: rollDiceLoss(choice),
      mode: choice.mode,
      value: choice.value ?? null,
      won: false,
      multiplier: 0,
    };
  }

  return {
    roll: rollDiceWin(choice),
    mode: choice.mode,
    value: choice.value ?? null,
    won: true,
    multiplier:
      choice.mode === "exact" ? DICE_EXACT_MULTIPLIER : DICE_RANGE_MULTIPLIER,
  };
}

export function isPlinkoLossBucket(bucket: number): boolean {
  return bucket >= 0 && bucket < PLINKO_FIRST_WIN_BUCKET_INDEX;
}

export function resolvePlinko(_choice: PlinkoChoice) {
  const lossDrop = randomInt(0, 100) < PLINKO_LOSS_RATE_PERCENT;

  const bucket = lossDrop
    ? weightedIndex(PLINKO_LOSS_BUCKET_WEIGHTS)
    : PLINKO_FIRST_WIN_BUCKET_INDEX + weightedIndex(PLINKO_WIN_BUCKET_WEIGHTS);

  const multiplier = PLINKO_MULTIPLIERS[bucket] ?? 0;

  return {
    bucket,
    multiplier,
    won: !lossDrop,
  };
}

export function resolveWheel(_choice: WheelChoice) {
  const forceLoss = randomInt(0, 100) < PLINKO_LOSS_RATE_PERCENT;

  const segment = forceLoss
    ? WHEEL_LOSS_SEGMENT_INDICES[weightedIndex(WHEEL_LOSS_SEGMENT_WEIGHTS)]!
    : WHEEL_WIN_SEGMENT_INDICES[weightedIndex(WHEEL_WIN_SEGMENT_WEIGHTS)]!;

  const picked = WHEEL_SEGMENTS[segment] ?? WHEEL_SEGMENTS[0]!;
  const multiplier = picked.multiplier;

  return {
    segment,
    label: picked.label,
    multiplier,
    won: !forceLoss,
  };
}
