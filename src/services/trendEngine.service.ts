import { GameColor } from "../utils/resultEngine";

const HISTORY_WINDOW = 20;
const MAX_SAME_COLOR_STREAK = 6;
const STREAK_SOFTEN_START = 4;
const MAX_VIOLET_STREAK = 2;
const MAX_VIOLET_IN_WINDOW = 5;

export const countTrailingColor = (
  history: GameColor[],
  color: GameColor
): number => {
  let count = 0;

  for (let index = history.length - 1; index >= 0; index -= 1) {
    if (history[index] !== color) {
      break;
    }

    count += 1;
  }

  return count;
};

export const countColorInHistory = (
  history: GameColor[],
  color: GameColor
): number => history.filter((entry) => entry === color).length;

export const isVioletAllowed = (history: GameColor[]): boolean => {
  const trailingViolet = countTrailingColor(history, "VIOLET");

  if (trailingViolet >= MAX_VIOLET_STREAK) {
    return false;
  }

  const violetInWindow = countColorInHistory(
    history.slice(-HISTORY_WINDOW),
    "VIOLET"
  );

  return violetInWindow < MAX_VIOLET_IN_WINDOW;
};

export const streakContinuationScore = (
  history: GameColor[],
  candidate: GameColor
): number => {
  const trailing = countTrailingColor(history, candidate);

  if (trailing >= HISTORY_WINDOW) {
    return 0;
  }

  if (trailing >= MAX_SAME_COLOR_STREAK) {
    return 0.05;
  }

  if (trailing >= STREAK_SOFTEN_START) {
    return Math.max(0.1, 1 - trailing * 0.15);
  }

  if (trailing >= 2) {
    return 0.85;
  }

  return 1;
};

export const trendScoreForColor = (
  history: GameColor[],
  candidate: GameColor
): number => {
  if (candidate === "VIOLET" && !isVioletAllowed(history)) {
    return 0;
  }

  return streakContinuationScore(history, candidate);
};

export const applyTrendConstraints = (
  patternColor: GameColor,
  history: GameColor[]
): GameColor => {
  if (patternColor === "VIOLET" && !isVioletAllowed(history)) {
    const alternatives: GameColor[] = ["GREEN", "RED"];
    return alternatives.sort(
      (left, right) =>
        trendScoreForColor(history, right) - trendScoreForColor(history, left)
    )[0];
  }

  const trailing = countTrailingColor(history, patternColor);

  if (trailing >= HISTORY_WINDOW) {
    const alternatives = (["GREEN", "RED", "VIOLET"] as GameColor[]).filter(
      (color) => color !== patternColor && trendScoreForColor(history, color) > 0
    );

    if (alternatives.length > 0) {
      return alternatives.sort(
        (left, right) =>
          trendScoreForColor(history, right) - trendScoreForColor(history, left)
      )[0];
    }
  }

  if (trailing >= MAX_SAME_COLOR_STREAK) {
    const alternatives = (["GREEN", "RED", "VIOLET"] as GameColor[]).filter(
      (color) =>
        color !== patternColor &&
        trendScoreForColor(history, color) >= 0.5 &&
        (color !== "VIOLET" || isVioletAllowed(history))
    );

    if (alternatives.length > 0) {
      return alternatives[Math.floor(Math.random() * alternatives.length)];
    }
  }

  return patternColor;
};

export const pickTrendFallbackColor = (history: GameColor[]): GameColor => {
  const candidates: GameColor[] = ["GREEN", "RED", "VIOLET"];

  const scored = candidates
    .map((color) => ({
      color,
      score: trendScoreForColor(history, color),
    }))
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score);

  if (scored.length === 0) {
    return Math.random() < 0.5 ? "GREEN" : "RED";
  }

  return scored[0].color;
};
