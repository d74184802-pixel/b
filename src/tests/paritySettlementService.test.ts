import { BetType } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";

vi.mock("../config/prisma", () => ({ prisma: {} }));

import {
  calculateParityReferralTotals,
  selectParitySettlementOutcome,
  type ParitySettlementBet,
} from "../services/paritySettlement.service";

const colorBet = (
  color: "RED" | "GREEN" | "VIOLET",
  amount: number
): ParitySettlementBet => ({
  type: BetType.COLOR,
  color,
  number: null,
  amount,
});

const numberBet = (number: number, amount: number): ParitySettlementBet => ({
  type: BetType.NUMBER,
  color: null,
  number,
  amount,
});

describe("selectParitySettlementOutcome", () => {
  it("keeps the locked result when there are no bets", () => {
    const selection = selectParitySettlementOutcome({
      lockedNumber: 2,
      bets: [],
      walletBalance: 0,
      totalSystemShare: 0,
      pickIndex: () => 0,
    });

    expect(selection.overridden).toBe(false);
    expect(selection.overrideReason).toBeNull();
    expect(selection.outcome).toEqual({ number: 2, color: "RED" });
  });

  it("keeps the locked result when wallet funds exactly cover the payout", () => {
    // Stake 100 on RED -> platformFee 10, systemShare 10 (no uplines).
    // Net payout on RED = 100 * 2 * 0.9 = 180.
    // roundDelta = 100 - 180 - 10 = -90.
    // availableBeforeDelta = walletBalance (80) + systemShare (10) = 90 -> break-even.
    const selection = selectParitySettlementOutcome({
      lockedNumber: 2,
      bets: [colorBet("RED", 100)],
      walletBalance: 80,
      totalSystemShare: 10,
      pickIndex: () => 0,
    });

    expect(selection.overridden).toBe(false);
    expect(selection.outcome).toEqual({ number: 2, color: "RED" });
    expect(selection.locked.projectedBalance).toBe(0);
    expect(selection.locked.affordable).toBe(true);
  });

  it("overrides a locked result when wallet funds are insufficient by 0.01", () => {
    // RED payout = 180, roundDelta = -90, availableBeforeDelta = 79.99 + 10 = 89.99.
    const selection = selectParitySettlementOutcome({
      lockedNumber: 2,
      bets: [colorBet("RED", 100)],
      walletBalance: 79.99,
      totalSystemShare: 10,
      pickIndex: () => 0,
    });

    expect(selection.overridden).toBe(true);
    expect(selection.overrideReason).toBe("INSUFFICIENT_WALLET_FUNDS");
    expect(selection.locked.affordable).toBe(false);
    expect(selection.selected.affordable).toBe(true);
    expect(selection.selected.winningPayout).toBe(0);
    expect(selection.outcome.color).not.toBe("RED");
  });

  it("selects the lowest winning exposure among affordable outcomes", () => {
    // RED = 100 (payout 180, delta -35, projected -20 -> unaffordable at wallet 0)
    // GREEN = 50 (payout 90, delta 55, projected 70 -> affordable)
    // VIOLET = 0 (payout 0, delta 135, projected 150 -> lowest payout & highest balance)
    const selection = selectParitySettlementOutcome({
      lockedNumber: 4,
      bets: [colorBet("RED", 100), colorBet("GREEN", 50)],
      walletBalance: 0,
      totalSystemShare: 15,
      pickIndex: () => 0,
    });

    expect(selection.overridden).toBe(true);
    expect(selection.locked.number).toBe(4);
    expect(selection.selected.color).toBe("VIOLET");
    expect(selection.selected.winningPayout).toBe(0);
    expect(selection.selected.projectedBalance).toBe(150);
  });

  it("accounts for number bets and avoids high-exposure digits on the same color", () => {
    // 100 on RED color + 100 on GREEN color + 50 on number 1 (GREEN).
    // Wallet = 0, totalStake = 250, totalPlatformFee = 25, totalSystemShare = 25.
    // On number 1: GREEN win (180) + number 1 win (405) = 585 -> unaffordable!
    // Other GREEN (3,7,9): payout = 180 -> affordable.
    // VIOLET (0,5): payout = 0 -> lowest winning exposure & affordable!
    const selection = selectParitySettlementOutcome({
      lockedNumber: 1,
      bets: [colorBet("RED", 100), colorBet("GREEN", 100), numberBet(1, 50)],
      walletBalance: 0,
      totalSystemShare: 25,
      pickIndex: () => 0,
    });

    expect(selection.overridden).toBe(true);
    expect(selection.locked.number).toBe(1);
    expect(selection.locked.affordable).toBe(false);
    expect(selection.selected.color).toBe("VIOLET");
    expect(selection.selected.winningPayout).toBe(0);
  });

  it("accounts for referral commissions reducing systemShare", () => {
    // Stake 100 on RED, fee 10. With 3 uplines (60% paid out), systemShare = 4.
    // At wallet = 85: available = 89 < 90 -> unaffordable (overrides).
    // Without uplines (systemShare = 10): available = 95 >= 90 -> affordable (keeps).
    const withReferrals = selectParitySettlementOutcome({
      lockedNumber: 2,
      bets: [colorBet("RED", 100)],
      walletBalance: 85,
      totalSystemShare: 4,
      pickIndex: () => 0,
    });
    const withoutReferrals = selectParitySettlementOutcome({
      lockedNumber: 2,
      bets: [colorBet("RED", 100)],
      walletBalance: 85,
      totalSystemShare: 10,
      pickIndex: () => 0,
    });

    expect(withReferrals.overridden).toBe(true);
    expect(withoutReferrals.overridden).toBe(false);
  });

  it("keeps the locked result when no outcome is affordable and locked is already least-damaging", () => {
    // Negative starting wallet balance where even 0-payout outcomes remain negative.
    // 0 and 5 are tied as least-damaging (payout 0, projected -50).
    const selection = selectParitySettlementOutcome({
      lockedNumber: 5,
      bets: [colorBet("RED", 100)],
      walletBalance: -140,
      totalSystemShare: 10,
      pickIndex: () => 0,
    });

    expect(selection.selected.number).toBe(5);
    expect(selection.overridden).toBe(false);
  });
});

describe("calculateParityReferralTotals", () => {
  it("caches upline lookups per user and sums platform fee and systemShare", async () => {
    const findUnique = vi.fn().mockImplementation(({ where }) => {
      if (where.id === "u1") return { referredById: "u2" };
      return { referredById: null };
    });
    const tx = { user: { findUnique } } as never;

    const totals = await calculateParityReferralTotals(tx, [
      { userId: "u1", amount: 100 },
      { userId: "u1", amount: 50 },
    ]);

    expect(findUnique).toHaveBeenCalledTimes(2); // u1 -> u2 -> null, cached for 2nd bet
    // Fees: 10 + 5 = 15. With 1 upline (30% fee paid): systemShare = 7 + 3.5 = 10.5.
    expect(totals).toEqual({
      totalStake: 150,
      totalPlatformFee: 15,
      totalSystemShare: 10.5,
    });
  });
});
