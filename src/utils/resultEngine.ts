export type OutcomeColors = "RED" | "GREEN" | "VIOLET";

/** Even → RED, Odd → GREEN; 0 → RED+VIOLET, 5 → GREEN+VIOLET */
export const getColorFromNumber = (num: number): string[] => {
  if (num === 0) {
    return ["RED", "VIOLET"];
  }

  if (num === 5) {
    return ["GREEN", "VIOLET"];
  }

  return num % 2 === 0 ? ["RED"] : ["GREEN"];
};

export const normalizeColors = (colors: string[]): string[] => {
  return [...new Set(colors.map((color) => color.toUpperCase()))];
};

export const outcomeFromNumber = (
  number: number,
  colors?: string[]
): { number: number; colors: string[] } => {
  if (!Number.isInteger(number) || number < 0 || number > 9) {
    throw new Error("Outcome number must be between 0 and 9");
  }

  return {
    number,
    colors: colors?.length ? normalizeColors(colors) : getColorFromNumber(number),
  };
};
