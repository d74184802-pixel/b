import { prisma } from "../config/prisma";
import {
  APP_SETTING_KEYS,
  DEFAULT_MINIMUM_SYSTEM_RESERVE,
  ensurePatternSettings,
  getAppSettingNumber,
  setAppSettingNumber,
} from "./appSetting.service";
import {
  analyzeColorOutcome,
  evaluateAllColorOutcomes,
  pickFallbackOutcome,
  pickSmartOverrideColor,
} from "./colorBalance.service";
import { fetchCurrentRoundBets, getSystemWalletBalance } from "./riskAnalysis.service";
import {
  applyTrendConstraints,
  trendScoreForColor,
} from "./trendEngine.service";
import {
  COLOR_TO_PATTERN_SYMBOL,
  GameColor,
  outcomeFromColor,
  PATTERN_SYMBOL_TO_COLOR,
  PatternSymbol,
  RoundOutcome,
} from "../utils/resultEngine";

export const PATTERN_FAMILIES: Record<number, string> = {
  1: "ABABABABAB",
  2: "AABBAABBAABB",
  3: "AAABBBAAABBB",
  4: "AAAABBBBAAAABBBB",
  5: "ABBAABBAABBA",
  6: "AABAABAABAAB",
  7: "ABBBAABBBAABBB",
  8: "AAABAAABAAAB",
  9: "AAABBAAABBAAABB",
  10: "AAAAAAAAAAAA",
  11: "BBBBBBBBBBBB",
  12: "ABCABCABCABC",
  13: "AABBCCAABBCC",
  14: "AAABBBCCCAAABBBCCC",
  15: "ABACABACABAC",
};

const AAAA_FAMILY = 10;
const BBBB_FAMILY = 11;

export type PatternState = {
  family: number;
  index: number;
  lastFamily: number | null;
  consecutiveAaaaCycles: number;
  consecutiveBbbbCycles: number;
};

export type GeneratedRoundResult = RoundOutcome & {
  patternFamily: number;
  patternPosition: number;
  patternColor: GameColor;
  overridden: boolean;
  overrideReason: string | null;
};

export const getPatternString = (family: number): string => {
  const pattern = PATTERN_FAMILIES[family];

  if (!pattern) {
    throw new Error(`Unknown pattern family: ${family}`);
  }

  return pattern;
};

export const symbolToColor = (symbol: string): GameColor => {
  const normalized = symbol.toUpperCase() as PatternSymbol;
  const color = PATTERN_SYMBOL_TO_COLOR[normalized];

  if (!color) {
    throw new Error(`Unknown pattern symbol: ${symbol}`);
  }

  return color;
};

export const loadPatternState = async (): Promise<PatternState> => {
  await ensurePatternSettings();

  const family = await getAppSettingNumber(APP_SETTING_KEYS.currentPatternFamily, 1);
  const index = await getAppSettingNumber(APP_SETTING_KEYS.currentPatternIndex, 0);
  const lastRaw = await getAppSettingNumber(APP_SETTING_KEYS.lastPatternFamily, 0);
  const consecutiveAaaaCycles = await getAppSettingNumber(
    APP_SETTING_KEYS.consecutiveAaaaCycles,
    0
  );
  const consecutiveBbbbCycles = await getAppSettingNumber(
    APP_SETTING_KEYS.consecutiveBbbbCycles,
    0
  );

  return {
    family,
    index,
    lastFamily: lastRaw > 0 ? lastRaw : null,
    consecutiveAaaaCycles,
    consecutiveBbbbCycles,
  };
};

export const savePatternState = async (state: PatternState): Promise<void> => {
  await setAppSettingNumber(APP_SETTING_KEYS.currentPatternFamily, state.family);
  await setAppSettingNumber(APP_SETTING_KEYS.currentPatternIndex, state.index);

  if (state.lastFamily !== null) {
    await setAppSettingNumber(APP_SETTING_KEYS.lastPatternFamily, state.lastFamily);
  }

  await setAppSettingNumber(
    APP_SETTING_KEYS.consecutiveAaaaCycles,
    state.consecutiveAaaaCycles
  );
  await setAppSettingNumber(
    APP_SETTING_KEYS.consecutiveBbbbCycles,
    state.consecutiveBbbbCycles
  );
};

export const readPatternColorAt = (
  family: number,
  index: number
): GameColor => {
  const pattern = getPatternString(family);
  const symbol = pattern[index % pattern.length];
  return symbolToColor(symbol);
};

export const peekPatternColors = (
  state: PatternState,
  count: number
): GameColor[] => {
  const pattern = getPatternString(state.family);
  const colors: GameColor[] = [];

  for (let offset = 0; offset < count; offset += 1) {
    const absoluteIndex = state.index + offset;
    const symbol = pattern[absoluteIndex % pattern.length];
    colors.push(symbolToColor(symbol));
  }

  return colors;
};

export const selectNextPatternFamily = (state: PatternState): number => {
  const availableFamilies = Object.keys(PATTERN_FAMILIES)
    .map(Number)
    .filter((family) => family !== state.family && family !== state.lastFamily)
    .filter((family) => {
      if (family === AAAA_FAMILY && state.consecutiveAaaaCycles >= 2) {
        return false;
      }

      if (family === BBBB_FAMILY && state.consecutiveBbbbCycles >= 2) {
        return false;
      }

      return true;
    });

  const fallbackFamilies = Object.keys(PATTERN_FAMILIES)
    .map(Number)
    .filter((family) => family !== state.family)
    .filter((family) => {
      if (family === AAAA_FAMILY && state.consecutiveAaaaCycles >= 2) {
        return false;
      }

      if (family === BBBB_FAMILY && state.consecutiveBbbbCycles >= 2) {
        return false;
      }

      return true;
    });

  const pool = availableFamilies.length > 0 ? availableFamilies : fallbackFamilies;
  const selected = pool[Math.floor(Math.random() * pool.length)];

  return selected;
};

export const advancePatternState = async (
  state: PatternState
): Promise<PatternState> => {
  const pattern = getPatternString(state.family);
  let nextIndex = state.index + 1;
  let nextFamily = state.family;
  let consecutiveAaaaCycles = state.consecutiveAaaaCycles;
  let consecutiveBbbbCycles = state.consecutiveBbbbCycles;
  let lastFamily = state.family;

  if (nextIndex >= pattern.length) {
    nextFamily = selectNextPatternFamily(state);
    nextIndex = 0;
    lastFamily = state.family;

    if (nextFamily === AAAA_FAMILY) {
      consecutiveAaaaCycles =
        state.family === AAAA_FAMILY ? state.consecutiveAaaaCycles + 1 : 1;
      consecutiveBbbbCycles = 0;
    } else if (nextFamily === BBBB_FAMILY) {
      consecutiveBbbbCycles =
        state.family === BBBB_FAMILY ? state.consecutiveBbbbCycles + 1 : 1;
      consecutiveAaaaCycles = 0;
    } else {
      consecutiveAaaaCycles = 0;
      consecutiveBbbbCycles = 0;
    }
  }

  const nextState: PatternState = {
    family: nextFamily,
    index: nextIndex,
    lastFamily,
    consecutiveAaaaCycles,
    consecutiveBbbbCycles,
  };

  await savePatternState(nextState);
  return nextState;
};

export const fetchRecentResultColors = async (
  limit = 20
): Promise<GameColor[]> => {
  const rounds = await prisma.gameRound.findMany({
    where: {
      status: "COMPLETED",
      resultColor: { not: null },
    },
    orderBy: { createdAt: "desc" },
    take: limit,
    select: { resultColor: true },
  });

  return rounds
    .map((round) => round.resultColor?.trim().toUpperCase())
    .filter((color): color is GameColor =>
      color === "GREEN" || color === "RED" || color === "VIOLET"
    )
    .reverse();
};

export const generateRoundResult = async (): Promise<GeneratedRoundResult> => {
  const [state, history, bets, balance, reserve] = await Promise.all([
    loadPatternState(), fetchRecentResultColors(), fetchCurrentRoundBets(), getSystemWalletBalance(),
    getAppSettingNumber(APP_SETTING_KEYS.minimumSystemReserve, DEFAULT_MINIMUM_SYSTEM_RESERVE),
  ]);
  return choosePatternResult(state, history, bets, balance, reserve);
};

export function choosePatternResult(
  state: Pick<PatternState, "family" | "index">,
  history: GameColor[],
  bets: Awaited<ReturnType<typeof fetchCurrentRoundBets>>,
  systemBalance: number,
  minimumReserve: number
): GeneratedRoundResult {
  const patternColor = readPatternColorAt(state.family, state.index);
  const trendColor = applyTrendConstraints(patternColor, history);
  const patternAnalysis = analyzeColorOutcome(
    systemBalance,
    minimumReserve,
    bets,
    patternColor
  );

  let finalColor = patternColor;
  let overridden = false;
  let overrideReason: string | null = null;

  if (!patternAnalysis.safe) {
    const allAnalyses = evaluateAllColorOutcomes(
      systemBalance,
      minimumReserve,
      bets
    );
    const safeAnalyses = allAnalyses.filter((analysis) => analysis.safe);

    if (safeAnalyses.length === 0) {
      const forced = pickFallbackOutcome(allAnalyses);
      finalColor = forced.color;
      overridden = true;
      overrideReason =
        forced.winningPayout > 0
          ? "SYSTEM_BALANCE_FORCE"
          : "SYSTEM_BALANCE_PROTECTION";
    } else {
      const selected = pickSmartOverrideColor(
        safeAnalyses,
        patternColor,
        trendColor
      );
      finalColor = selected.color;
      overridden = true;
      overrideReason = "SYSTEM_BALANCE_PROTECTION";
    }
  } else if (trendColor !== patternColor) {
    const trendAnalysis = analyzeColorOutcome(
      systemBalance,
      minimumReserve,
      bets,
      trendColor
    );

    if (trendAnalysis.safe) {
      const patternScore = trendScoreForColor(history, patternColor);
      const trendScore = trendScoreForColor(history, trendColor);

      if (trendScore > patternScore || Math.random() < 0.35) {
        finalColor = trendColor;
        overridden = true;
        overrideReason = "TREND_BALANCING";
      }
    }
  }

  const finalAnalysis = analyzeColorOutcome(
    systemBalance,
    minimumReserve,
    bets,
    finalColor
  );

  return {
    ...outcomeFromColor(finalColor, finalAnalysis.number),
    patternFamily: state.family,
    patternPosition: state.index,
    patternColor,
    overridden,
    overrideReason,
  };
};

export const getPatternAdminSnapshot = async () => {
  const state = await loadPatternState();
  const pattern = getPatternString(state.family);
  const nextOutcomes = peekPatternColors(state, 10).map((color, offset) => ({
    position: state.index + offset,
    symbol: COLOR_TO_PATTERN_SYMBOL[color],
    color,
  }));

  return {
    currentPatternFamily: state.family,
    currentPatternPosition: state.index,
    patternLength: pattern.length,
    pattern,
    nextTenOutcomes: nextOutcomes,
  };
};

export const initializePatternEngine = async (): Promise<void> => {
  await ensurePatternSettings();
};
