import { describe, expect, it } from "vitest";
import {
  analyzeColorOutcome,
  bestNumberForColor,
  pickFallbackOutcome,
  pickSmartOverrideColor,
  scoreCandidateColor,
} from "../services/colorBalance.service";
import {
  PATTERN_FAMILIES,
  readPatternColorAt,
  selectNextPatternFamily,
  symbolToColor,
} from "../services/patternEngine.service";
import {
  applyTrendConstraints,
  countTrailingColor,
  isVioletAllowed,
} from "../services/trendEngine.service";
import {
  getColorFromNumber,
  type GameColor,
  numbersForColor,
  outcomeFromColor,
  outcomeFromNumber,
} from "../utils/resultEngine";

describe("resultEngine", () => {
  it("returns a single color for every number", () => {
    expect(getColorFromNumber(0)).toBe("VIOLET");
    expect(getColorFromNumber(5)).toBe("VIOLET");
    expect(getColorFromNumber(2)).toBe("RED");
    expect(getColorFromNumber(3)).toBe("GREEN");
  });

  it("never returns combined colors from outcome helpers", () => {
    expect(outcomeFromNumber(0).color).toBe("VIOLET");
    expect(outcomeFromNumber(5).color).toBe("VIOLET");
    expect(outcomeFromColor("RED").color).toBe("RED");
  });

  it("maps pattern symbols to colors", () => {
    expect(symbolToColor("A")).toBe("GREEN");
    expect(symbolToColor("B")).toBe("RED");
    expect(symbolToColor("C")).toBe("VIOLET");
  });
});

describe("patternEngine", () => {
  it("reads family 6 at index 2 as RED", () => {
    expect(readPatternColorAt(6, 2)).toBe("RED");
  });

  it("defines all 15 pattern families", () => {
    expect(Object.keys(PATTERN_FAMILIES)).toHaveLength(15);
    expect(PATTERN_FAMILIES[1]).toBe("ABABABABAB");
    expect(PATTERN_FAMILIES[15]).toBe("ABACABACABAC");
  });

  it("never repeats the same family twice in a row", () => {
    const next = selectNextPatternFamily({
      family: 6,
      index: 11,
      lastFamily: 5,
      consecutiveAaaaCycles: 0,
      consecutiveBbbbCycles: 0,
    });

    expect(next).not.toBe(6);
  });

  it("limits AAAA family to two consecutive cycles", () => {
    const next = selectNextPatternFamily({
      family: 10,
      index: 11,
      lastFamily: 9,
      consecutiveAaaaCycles: 2,
      consecutiveBbbbCycles: 0,
    });

    expect(next).not.toBe(10);
  });
});

describe("trendEngine", () => {
  it("blocks more than two consecutive violet results", () => {
    const history = ["VIOLET", "VIOLET"] as const;
    expect(isVioletAllowed([...history])).toBe(false);
    expect(applyTrendConstraints("VIOLET", [...history])).not.toBe("VIOLET");
  });

  it("softens long green streaks", () => {
    const history = Array<GameColor>(6).fill("GREEN");
    const adjusted = applyTrendConstraints("GREEN", history);
    expect(countTrailingColor(history, "GREEN")).toBe(6);
    expect(adjusted === "GREEN" || adjusted === "RED" || adjusted === "VIOLET").toBe(
      true
    );
  });
});

describe("colorBalance", () => {
  it("randomizes among tied lowest-payout numbers when no number bets", () => {
    const results = new Set<number>();

    for (let index = 0; index < 40; index += 1) {
      results.add(bestNumberForColor("GREEN", []));
      results.add(bestNumberForColor("RED", []));
    }

    expect(results.has(1)).toBe(true);
    expect(results.has(2)).toBe(true);
    expect([...results].every((number) => numbersForColor("GREEN").includes(number) || numbersForColor("RED").includes(number))).toBe(true);
    expect(results.size).toBeGreaterThan(2);
  });

  it("picks the only lowest-payout number when number bets differ", () => {
    const bets = [{ type: "NUMBER" as const, color: null, number: 1, amount: 1000 }];

    expect(bestNumberForColor("GREEN", bets)).not.toBe(1);
    expect(numbersForColor("GREEN")).toContain(bestNumberForColor("GREEN", bets));
  });

  it("keeps balance above minimum reserve", () => {
    const analysis = analyzeColorOutcome(
      10000,
      5000,
      [{ type: "COLOR", color: "GREEN", number: null, amount: 1000 }],
      "GREEN"
    );

    expect(analysis.safe).toBe(true);
    expect(analysis.remainingBalance).toBeGreaterThanOrEqual(5000);
  });

  it("allows publish with no bets even when wallet is below reserve", () => {
    const analysis = analyzeColorOutcome(1860, 5000, [], "GREEN");

    expect(analysis.safe).toBe(true);
    expect(analysis.winningPayout).toBe(0);
  });

  it("picks least damaging outcome when all colors breach reserve", () => {
    const bets = [{ type: "COLOR" as const, color: "GREEN", number: null, amount: 5000 }];
    const analyses = (["GREEN", "RED", "VIOLET"] as const).map((color) =>
      analyzeColorOutcome(6000, 5000, bets, color)
    );

    const fallback = pickFallbackOutcome(analyses);
    expect(fallback.color).toBe("RED");
  });

  it("still returns least damaging outcome when every color goes negative", () => {
    const bets = [
      { type: "COLOR" as const, color: "GREEN", number: null, amount: 20_000 },
    ];
    const analyses = (["GREEN", "RED", "VIOLET"] as const).map((color) =>
      analyzeColorOutcome(1000, 5000, bets, color)
    );

    const fallback = pickFallbackOutcome(analyses);
    expect(fallback.remainingBalance).toBeGreaterThanOrEqual(
      Math.max(...analyses.map((entry) => entry.remainingBalance))
    );
  });

  it("prefers lowest payout among safe overrides", () => {
    const safeAnalyses = [
      {
        color: "GREEN" as const,
        number: 1,
        winningPayout: 2000,
        losingBets: 1000,
        remainingBalance: 9000,
        safe: true,
      },
      {
        color: "RED" as const,
        number: 2,
        winningPayout: 500,
        losingBets: 1000,
        remainingBalance: 10500,
        safe: true,
      },
    ];

    const selected = pickSmartOverrideColor(safeAnalyses, "GREEN", "GREEN");
    expect(selected.color).toBe("RED");
  });

  it("scores pattern priority highest", () => {
    expect(
      scoreCandidateColor("GREEN", "GREEN", "RED", "VIOLET")
    ).toBeGreaterThan(scoreCandidateColor("RED", "GREEN", "RED", "VIOLET"));
  });
});
