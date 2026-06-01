import { describe, expect, it } from "vitest";
import {
  computePayout,
  multiplierAtElapsedMs,
  sampleCrashPoint,
} from "../utils/aviator/aviatorMath";

describe("aviatorMath", () => {
  it("starts multiplier at 1", () => {
    expect(multiplierAtElapsedMs(0)).toBe(1);
  });

  it("grows exponentially", () => {
    const atOneSecond = multiplierAtElapsedMs(1000);
    expect(atOneSecond).toBeGreaterThan(1);
    expect(atOneSecond).toBeLessThan(1.2);
  });

  it("floors payout amount", () => {
    expect(computePayout(100, 2.14)).toBe(214);
    expect(computePayout(99, 1.5)).toBe(148);
  });

  it("samples crash points within bounds", () => {
    for (let index = 0; index < 100; index += 1) {
      const point = sampleCrashPoint();
      expect(point).toBeGreaterThanOrEqual(1);
      expect(point).toBeLessThanOrEqual(100);
    }
  });
});
