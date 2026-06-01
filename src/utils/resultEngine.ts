export type GameColor = "RED" | "GREEN" | "VIOLET";

export type PatternSymbol = "A" | "B" | "C";

export interface RoundOutcome {
  color: GameColor;
  number: number;
  patternFamily?: number;
  patternPosition?: number;
  patternColor?: GameColor;
  overridden?: boolean;
  overrideReason?: string | null;
}

const GREEN_NUMBERS = [1, 3, 7, 9];
const RED_NUMBERS = [2, 4, 6, 8];
const VIOLET_NUMBERS = [0, 5];

export const PATTERN_SYMBOL_TO_COLOR: Record<PatternSymbol, GameColor> = {
  A: "GREEN",
  B: "RED",
  C: "VIOLET",
};

export const COLOR_TO_PATTERN_SYMBOL: Record<GameColor, PatternSymbol> = {
  GREEN: "A",
  RED: "B",
  VIOLET: "C",
};

/** Single winning color only — VIOLET is never combined with RED or GREEN. */
export const getColorFromNumber = (num: number): GameColor => {
  if (num === 0 || num === 5) {
    return "VIOLET";
  }

  return num % 2 === 0 ? "RED" : "GREEN";
};

export const numbersForColor = (color: GameColor): number[] => {
  switch (color) {
    case "GREEN":
      return GREEN_NUMBERS;
    case "RED":
      return RED_NUMBERS;
    case "VIOLET":
      return VIOLET_NUMBERS;
  }
};

export const defaultNumberForColor = (color: GameColor): number => {
  switch (color) {
    case "GREEN":
      return 1;
    case "RED":
      return 2;
    case "VIOLET":
      return 0;
  }
};

export const normalizeColor = (color: string): GameColor => {
  const normalized = color.trim().toUpperCase();

  if (normalized === "RED" || normalized === "GREEN" || normalized === "VIOLET") {
    return normalized;
  }

  throw new Error(`Invalid color: ${color}`);
};

export const outcomeFromColor = (
  color: GameColor,
  number?: number
): RoundOutcome => {
  const validNumbers = numbersForColor(color);
  const resolvedNumber =
    number !== undefined && validNumbers.includes(number)
      ? number
      : defaultNumberForColor(color);

  return {
    color,
    number: resolvedNumber,
  };
};

export const outcomeFromNumber = (
  number: number,
  color?: GameColor
): RoundOutcome => {
  if (!Number.isInteger(number) || number < 0 || number > 9) {
    throw new Error("Outcome number must be between 0 and 9");
  }

  const resolvedColor = color ?? getColorFromNumber(number);
  const validNumbers = numbersForColor(resolvedColor);

  if (!validNumbers.includes(number)) {
    return outcomeFromColor(resolvedColor);
  }

  return {
    color: resolvedColor,
    number,
  };
};

export const toPublicResult = (outcome: RoundOutcome) => ({
  color: outcome.color,
  number: outcome.number,
  result: outcome.color,
});

/** Admin UI chips: 0/5 show dual colors; others use the winning color. */
export const colorsForOutcomeDisplay = (
  outcome: Pick<RoundOutcome, "color" | "number">
): GameColor[] => {
  if (outcome.number === 0) {
    return ["RED", "VIOLET"];
  }

  if (outcome.number === 5) {
    return ["GREEN", "VIOLET"];
  }

  return [outcome.color];
};

export const withOutcomeColors = <T extends Pick<RoundOutcome, "color" | "number">>(
  outcome: T
): T & { colors: GameColor[] } => ({
  ...outcome,
  colors: colorsForOutcomeDisplay(outcome),
});
