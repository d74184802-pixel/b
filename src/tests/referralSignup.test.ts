import { describe, expect, it } from "vitest";
import {
  getSignupBalanceForReferral,
  REFERRAL_SIGNUP_BONUS,
} from "../services/referral.service";

describe("referral signup bonus", () => {
  it("grants 100 when user signs up with a referral", () => {
    expect(getSignupBalanceForReferral("referrer-id")).toBe(REFERRAL_SIGNUP_BONUS);
    expect(REFERRAL_SIGNUP_BONUS).toBe(100);
  });

  it("grants 0 without referral", () => {
    expect(getSignupBalanceForReferral(null)).toBe(0);
  });
});
