import { describe, expect, it, vi } from "vitest";
import { returnedWinnings, winningsUsedForStake } from "../utils/security/wallet";

vi.mock("../config/prisma", () => ({ prisma: {} }));

describe("withdrawable winnings", () => {
  it("restores the winnings-funded stake and credits the profit", () => {
    const used = winningsUsedForStake(839, 739, 300);
    expect(used).toBe(200);
    expect(739 - used + returnedWinnings(300, used, 540)).toBe(979);
  });

  it("keeps ordinary stake restricted and caps partial returns at the payout", () => {
    expect(returnedWinnings(300, 0, 540)).toBe(240);
    expect(returnedWinnings(300, 200, 100)).toBe(100);
    expect(returnedWinnings(300, 200, 0)).toBe(0);
  });
});
