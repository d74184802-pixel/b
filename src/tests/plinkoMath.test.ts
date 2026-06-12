import { describe, expect, it } from "vitest";
import { PLINKO_LOSS_RATE_PERCENT, PLINKO_MULTIPLIERS } from "../utils/instant/instant.constants";
import { isPlinkoLossBucket, resolvePlinko } from "../utils/instant/instant.math";

describe("resolvePlinko", () => {
  it("maps loss buckets to multipliers below profit threshold", () => {
    for (let i = 0; i < 500; i += 1) {
      const outcome = resolvePlinko({});
      if (isPlinkoLossBucket(outcome.bucket)) {
        expect(outcome.won).toBe(false);
        expect(outcome.multiplier).toBeLessThanOrEqual(1);
        expect(PLINKO_MULTIPLIERS[outcome.bucket]).toBe(outcome.multiplier);
      } else {
        expect(outcome.won).toBe(true);
        expect(outcome.multiplier).toBeGreaterThanOrEqual(1.5);
      }
    }
  });

  it(`lands on loss about ${PLINKO_LOSS_RATE_PERCENT}% of drops`, () => {
    const rounds = 20_000;
    let losses = 0;

    for (let i = 0; i < rounds; i += 1) {
      const outcome = resolvePlinko({});
      if (!outcome.won) {
        losses += 1;
      }
    }

    const lossRate = (losses / rounds) * 100;
    expect(lossRate).toBeGreaterThan(PLINKO_LOSS_RATE_PERCENT - 3);
    expect(lossRate).toBeLessThan(PLINKO_LOSS_RATE_PERCENT + 3);
  });
});
