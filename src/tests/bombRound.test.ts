import { describe, expect, it } from "vitest";
import {
  BOMB_LOSS_RATE_BY_TARGET,
  BOMB_MINE_COUNT,
  BOMB_TILE_COUNT,
  bombLossRateForTarget,
  bombMultiplierForSafePicks,
} from "../utils/instant/instant.constants";
import { pickBombMines, resolveBombPick } from "../utils/instant/instant.math";

describe("pickBombMines", () => {
  it("places one mine on a nine-tile board (eight safe tiles)", () => {
    const mines = pickBombMines();
    expect(mines).toHaveLength(BOMB_MINE_COUNT);
    expect(new Set(mines).size).toBe(BOMB_MINE_COUNT);
    mines.forEach((tile) => {
      expect(tile).toBeGreaterThanOrEqual(0);
      expect(tile).toBeLessThan(BOMB_TILE_COUNT);
    });
  });

  it("maps safe picks to multiplier ladder up to 9×", () => {
    expect(bombMultiplierForSafePicks(1)).toBe(1);
    expect(bombMultiplierForSafePicks(7)).toBe(7);
    expect(bombMultiplierForSafePicks(8)).toBe(9);
  });
});

describe("bombLossRateForTarget", () => {
  it("maps target multipliers to configured loss rates", () => {
    expect(bombLossRateForTarget(1)).toBe(BOMB_LOSS_RATE_BY_TARGET[1]);
    expect(bombLossRateForTarget(2)).toBe(BOMB_LOSS_RATE_BY_TARGET[2]);
    expect(bombLossRateForTarget(3)).toBe(BOMB_LOSS_RATE_BY_TARGET[3]);
    expect(bombLossRateForTarget(4)).toBe(BOMB_LOSS_RATE_BY_TARGET[4]);
    expect(bombLossRateForTarget(5)).toBe(BOMB_LOSS_RATE_BY_TARGET[5]);
    expect(bombLossRateForTarget(9)).toBe(BOMB_LOSS_RATE_BY_TARGET[5]);
  });
});

describe("resolveBombPick", () => {
  it.each([1, 2, 3, 4, 5] as const)(
    "forces loss about %s%% of picks for target %sx",
    (target) => {
      const rounds = 15_000;
      let losses = 0;
      const expected = BOMB_LOSS_RATE_BY_TARGET[target];

      for (let i = 0; i < rounds; i += 1) {
        const outcome = resolveBombPick({
          tile: 0,
          mines: [0],
          picks: [],
          targetMultiplier: target,
        });
        if (outcome.hitMine) {
          losses += 1;
        }
      }

      const lossRate = (losses / rounds) * 100;
      expect(lossRate).toBeGreaterThan(expected - 3);
      expect(lossRate).toBeLessThan(expected + 3);
    },
  );

  it("relocates the mine on a forced safe pick", () => {
    for (let i = 0; i < 200; i += 1) {
      const outcome = resolveBombPick({
        tile: 0,
        mines: [0],
        picks: [],
        targetMultiplier: 1,
      });
      if (!outcome.hitMine) {
        expect(outcome.mines).not.toContain(0);
        expect(outcome.multiplier).toBeGreaterThan(0);
      }
    }
  });
});
