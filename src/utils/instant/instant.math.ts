import { randomInt } from "crypto";
import {
  ANDAR_BAHAR_MULTIPLIER,
  bombLossRateForTarget,
  bombMultiplierForSafePicks,
  BOMB_MINE_COUNT,
  BOMB_TILE_COUNT,
  CARD_RANKS,
  CARD_SUITS,
  DICE_EXACT_MULTIPLIER,
  DICE_RANGE_MULTIPLIER,
  HORSES,
  HORSE_WIN_WEIGHTS,
  MONOPOLY_LOSS_SEGMENT_INDICES,
  MONOPOLY_LOSS_SEGMENT_WEIGHTS,
  MONOPOLY_SEGMENTS,
  MONOPOLY_WIN_SEGMENT_INDICES,
  MONOPOLY_WIN_SEGMENT_WEIGHTS,
  PLINKO_FIRST_WIN_BUCKET_INDEX,
  PLINKO_LOSS_BUCKET_WEIGHTS,
  PLINKO_LOSS_RATE_PERCENT,
  PLINKO_MULTIPLIERS,
  PLINKO_WIN_BUCKET_WEIGHTS,
  rouletteColor,
  ROULETTE_EVEN_MONEY_MULTIPLIER,
  ROULETTE_SLOT_COUNT,
  ROULETTE_STRAIGHT_MULTIPLIER,
  TEEN_PATTI_MULTIPLIER,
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

type Card = { rank: number; suit: number };

function shuffledDeck(): Card[] {
  const deck: Card[] = [];
  for (let suit = 0; suit < CARD_SUITS.length; suit += 1) {
    for (let rank = 0; rank < CARD_RANKS.length; rank += 1) {
      deck.push({ rank, suit });
    }
  }
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = randomInt(0, i + 1);
    [deck[i], deck[j]] = [deck[j]!, deck[i]!];
  }
  return deck;
}

const cardLabel = (card: Card): string => `${CARD_RANKS[card.rank]}${CARD_SUITS[card.suit]}`;

export type RouletteBet = "red" | "black" | "odd" | "even" | "low" | "high" | "number";
export type RouletteChoice = { bet: RouletteBet; number?: number };

export function resolveRoulette(choice: RouletteChoice) {
  const spin = randomInt(0, ROULETTE_SLOT_COUNT);
  const color = rouletteColor(spin);

  let won = false;
  if (choice.bet === "number") {
    won = spin === choice.number;
  } else if (spin !== 0) {
    const isRed = color === "red";
    const isEven = spin % 2 === 0;
    const isLow = spin <= 18;
    won =
      (choice.bet === "red" && isRed) ||
      (choice.bet === "black" && !isRed) ||
      (choice.bet === "even" && isEven) ||
      (choice.bet === "odd" && !isEven) ||
      (choice.bet === "low" && isLow) ||
      (choice.bet === "high" && !isLow);
  }

  const multiplier = won
    ? choice.bet === "number"
      ? ROULETTE_STRAIGHT_MULTIPLIER
      : ROULETTE_EVEN_MONEY_MULTIPLIER
    : 0;

  return { spin, color, bet: choice.bet, number: choice.number ?? null, won, multiplier };
}

export type AndarBaharSide = "andar" | "bahar";
export type AndarBaharChoice = { side: AndarBaharSide };

export function resolveAndarBahar(choice: AndarBaharChoice) {
  const deck = shuffledDeck();
  const joker = deck.shift()!;
  const dealt: { side: AndarBaharSide; card: string }[] = [];
  let winningSide: AndarBaharSide = "bahar";

  for (let i = 0; i < deck.length; i += 1) {
    const side: AndarBaharSide = i % 2 === 0 ? "bahar" : "andar";
    const card = deck[i]!;
    dealt.push({ side, card: cardLabel(card) });
    if (card.rank === joker.rank) {
      winningSide = side;
      break;
    }
  }

  const won = choice.side === winningSide;

  return {
    joker: cardLabel(joker),
    side: choice.side,
    winningSide,
    cards: dealt,
    won,
    multiplier: won ? ANDAR_BAHAR_MULTIPLIER : 0,
  };
}

/** Ranks a 3-card Teen Patti hand into a comparable score (higher wins). */
function teenPattiScore(cards: Card[]): number {
  const ranks = cards.map((c) => c.rank).sort((a, b) => b - a);
  const [a, b, c] = ranks as [number, number, number];
  const isFlush = cards.every((card) => card.suit === cards[0]!.suit);
  const isTrail = a === b && b === c;
  const isSequence = a - b === 1 && b - c === 1;
  const isPair = a === b || b === c;

  let category = 0;
  if (isTrail) category = 5;
  else if (isSequence && isFlush) category = 4;
  else if (isSequence) category = 3;
  else if (isFlush) category = 2;
  else if (isPair) category = 1;

  let [t1, t2, t3] = [a, b, c];
  if (isPair && !isTrail) {
    const kicker = a === b ? c : a;
    [t1, t2, t3] = [b, b, kicker];
  }

  return category * 1_000_000 + t1 * 10_000 + t2 * 100 + t3;
}

export type TeenPattiSide = "player" | "dealer";
export type TeenPattiChoice = { bet: TeenPattiSide };

export function resolveTeenPatti(choice: TeenPattiChoice) {
  const deck = shuffledDeck();
  const player = deck.slice(0, 3);
  const dealer = deck.slice(3, 6);
  const playerScore = teenPattiScore(player);
  const dealerScore = teenPattiScore(dealer);
  const winner: TeenPattiSide | "tie" =
    playerScore > dealerScore ? "player" : dealerScore > playerScore ? "dealer" : "tie";
  const won = winner !== "tie" && choice.bet === winner;

  return {
    bet: choice.bet,
    winner,
    playerCards: player.map(cardLabel),
    dealerCards: dealer.map(cardLabel),
    won,
    multiplier: won ? TEEN_PATTI_MULTIPLIER : 0,
  };
}

export type HorseRacingChoice = { horse: number };

export function resolveHorseRacing(choice: HorseRacingChoice) {
  const winner = weightedIndex(HORSE_WIN_WEIGHTS);
  const won = choice.horse === winner;

  const rest = HORSES.map((_, index) => index).filter((index) => index !== winner);
  for (let i = rest.length - 1; i > 0; i -= 1) {
    const j = randomInt(0, i + 1);
    [rest[i], rest[j]] = [rest[j]!, rest[i]!];
  }

  return {
    horse: choice.horse,
    winner,
    order: [winner, ...rest],
    won,
    multiplier: won ? HORSES[winner]!.multiplier : 0,
  };
}

export type MonopolyChoice = Record<string, never>;

export function resolveMonopoly(_choice: MonopolyChoice) {
  const forceLoss = randomInt(0, 100) < PLINKO_LOSS_RATE_PERCENT;

  const segment = forceLoss
    ? MONOPOLY_LOSS_SEGMENT_INDICES[weightedIndex(MONOPOLY_LOSS_SEGMENT_WEIGHTS)]!
    : MONOPOLY_WIN_SEGMENT_INDICES[weightedIndex(MONOPOLY_WIN_SEGMENT_WEIGHTS)]!;

  const picked = MONOPOLY_SEGMENTS[segment] ?? MONOPOLY_SEGMENTS[0]!;

  return {
    segment,
    label: picked.label,
    multiplier: picked.multiplier,
    won: !forceLoss,
  };
}
