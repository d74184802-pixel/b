import { describe, expect, it } from "vitest";
import { PLINKO_LOSS_RATE_PERCENT } from "../utils/instant/instant.constants";
import { resolveDice, resolveWheel } from "../utils/instant/instant.math";

describe("resolveDice", () => {
  it(`forces loss about ${PLINKO_LOSS_RATE_PERCENT}% of rolls`, () => {
    const rounds = 20_000;
    let losses = 0;

    for (let i = 0; i < rounds; i += 1) {
      const outcome = resolveDice({ mode: "low" });
      if (!outcome.won) {
        losses += 1;
        expect(outcome.multiplier).toBe(0);
        expect(outcome.roll).toBeGreaterThanOrEqual(4);
      } else {
        expect(outcome.roll).toBeLessThanOrEqual(3);
        expect(outcome.multiplier).toBe(1.9);
      }
    }

    const lossRate = (losses / rounds) * 100;
    expect(lossRate).toBeGreaterThan(PLINKO_LOSS_RATE_PERCENT - 3);
    expect(lossRate).toBeLessThan(PLINKO_LOSS_RATE_PERCENT + 3);
  });

  it("shows a losing exact roll that does not match the pick", () => {
    for (let i = 0; i < 300; i += 1) {
      const outcome = resolveDice({ mode: "exact", value: 4 });
      if (!outcome.won) {
        expect(outcome.roll).not.toBe(4);
        return;
      }
    }
  });
});

describe("resolveWheel", () => {
  it(`forces loss about ${PLINKO_LOSS_RATE_PERCENT}% of spins`, () => {
    const rounds = 20_000;
    let losses = 0;

    for (let i = 0; i < rounds; i += 1) {
      const outcome = resolveWheel({});
      if (!outcome.won) {
        losses += 1;
        expect(outcome.multiplier).toBeLessThanOrEqual(1);
      } else {
        expect(outcome.multiplier).toBeGreaterThanOrEqual(1.5);
      }
    }

    const lossRate = (losses / rounds) * 100;
    expect(lossRate).toBeGreaterThan(PLINKO_LOSS_RATE_PERCENT - 3);
    expect(lossRate).toBeLessThan(PLINKO_LOSS_RATE_PERCENT + 3);
  });
});
