import { describe, expect, it } from "vitest";
import { splitReferralFee } from "../services/referralCommission.service";

describe("splitReferralFee", () => {
  const fee = 10;

  it("level 1: 30% referrer, 70% system", () => {
    const { referrerCommissions, systemShare } = splitReferralFee(fee, 1);
    expect(referrerCommissions).toEqual([3]);
    expect(systemShare).toBe(7);
  });

  it("level 2: 30% + 20% referrers, 50% system", () => {
    const { referrerCommissions, systemShare } = splitReferralFee(fee, 2);
    expect(referrerCommissions).toEqual([3, 2]);
    expect(systemShare).toBe(5);
  });

  it("level 3: 30% + 20% + 10% referrers, 40% system", () => {
    const { referrerCommissions, systemShare } = splitReferralFee(fee, 3);
    expect(referrerCommissions).toEqual([3, 2, 1]);
    expect(systemShare).toBe(4);
  });

  it("no uplines: full fee to system", () => {
    const { referrerCommissions, systemShare } = splitReferralFee(fee, 0);
    expect(referrerCommissions).toEqual([]);
    expect(systemShare).toBe(10);
  });
});
