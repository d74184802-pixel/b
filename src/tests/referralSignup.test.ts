import { describe, expect, it } from "vitest";
import {
  getSignupBalanceForReferral,
  REFERRAL_SIGNUP_BONUS,
  REFERRAL_REFERRER_BONUS,
  REFERRAL_SIGNUP_PLAN,
  REFERRAL_REFERRER_PLAN,
} from "../services/referral.service";

describe("referral signup bonus", () => {
  it("grants 20 when user signs up with a referral", () => {
    expect(getSignupBalanceForReferral("referrer-id")).toBe(REFERRAL_SIGNUP_BONUS);
    expect(REFERRAL_SIGNUP_BONUS).toBe(20);
  });

  it("offers the referrer 200 and reports the configured rewards in both plans", () => {
    expect(REFERRAL_REFERRER_BONUS).toBe(200);
    expect(REFERRAL_SIGNUP_PLAN.signupBonus).toBe(20);
    expect(REFERRAL_REFERRER_PLAN.referrerBonus).toBe(200);
    expect(REFERRAL_SIGNUP_PLAN.description).toContain("₹20");
    expect(REFERRAL_REFERRER_PLAN.description).toContain("₹200");
  });

  it("grants 0 without referral", () => {
    expect(getSignupBalanceForReferral(null)).toBe(0);
  });
});
