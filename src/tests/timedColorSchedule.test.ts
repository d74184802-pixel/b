import { describe, expect, it } from "vitest";
import { getTimedColorRound } from "../services/timedColorSchedule";

describe("timed color round schedule", () => {
  it.each([
    ["PARITY", 180_000],
    ["SAPRE", 120_000],
  ] as const)("uses independent UTC-aligned %s periods", (game, duration) => {
    const open = getTimedColorRound(game, duration * 4);
    expect(open.id).toBe(`${game}-4`);
    expect(open.startsAt.getTime()).toBe(duration * 4);
    expect(open.endsAt.getTime()).toBe(duration * 5);
    expect(open.isLocked).toBe(false);
    expect(getTimedColorRound(game, duration * 5 - 5_001).isLocked).toBe(false);
    expect(getTimedColorRound(game, duration * 5 - 5_000).isLocked).toBe(true);
    expect(getTimedColorRound(game, duration * 5).id).toBe(`${game}-5`);
  });

  it("rejects invalid timestamps", () => {
    expect(() => getTimedColorRound("PARITY", -1)).toThrow();
    expect(() => getTimedColorRound("PARITY", NaN)).toThrow();
  });
});
