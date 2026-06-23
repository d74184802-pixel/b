import { describe, expect, it } from "vitest";
import {
  computeMaxSafeAviatorCrashPoint,
  simulateAviatorHouseDelta,
} from "../services/aviator/aviatorRisk.service";

describe("aviatorRisk", () => {
  it("normalizes admin crash values to two decimals", async () => {
    const { normalizeAviatorCrashPoint } = await import(
      "../services/aviator/aviatorMaintenance.service"
    );

    expect(normalizeAviatorCrashPoint(2.456)).toBe(2.45);
    expect(normalizeAviatorCrashPoint(0.5)).toBeNull();
    expect(normalizeAviatorCrashPoint(101)).toBeNull();
  });

  it("caps crash when uncashed bets would breach reserve", () => {
    const bets = [{ amount: 5000, autoCashOut: null }];
    const maxSafe = computeMaxSafeAviatorCrashPoint(5000, 8000, bets);

    expect(maxSafe).toBe(1);
  });

  it("allows high crash when there are no bets", () => {
    expect(computeMaxSafeAviatorCrashPoint(100, 1000, [])).toBe(100);
  });

  it("limits crash when auto cash-out exceeds reserve", () => {
    const bets = [{ amount: 5000, autoCashOut: 3 as number | null }];
    const maxSafe = computeMaxSafeAviatorCrashPoint(5000, 8000, bets);

    expect(maxSafe).toBeLessThan(3);
    expect(maxSafe).toBeGreaterThanOrEqual(1);
  });

  it("counts auto cash-outs in house delta", () => {
    const bets = [{ amount: 100, autoCashOut: 2 as number | null }];
    const delta = simulateAviatorHouseDelta(bets, 2, "conservative");

    expect(delta).toBeLessThan(100);
  });
});
