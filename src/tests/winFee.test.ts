import { describe, expect, it } from "vitest";
import { applyWinFee } from "../utils/winFee";

describe("applyWinFee", () => {
  it("deducts 10% from gross winnings", () => {
    expect(applyWinFee(200)).toEqual({
      grossWin: 200,
      netPayout: 180,
      fee: 20,
    });
  });

  it("returns zeros for non-wins", () => {
    expect(applyWinFee(0)).toEqual({
      grossWin: 0,
      netPayout: 0,
      fee: 0,
    });
  });
});
