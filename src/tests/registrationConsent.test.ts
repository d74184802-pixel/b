import type { Request, Response } from "express";
import { beforeEach, expect, it, vi } from "vitest";
import { register } from "../controllers/auth.controller";
import { verifyRegistrationOtp } from "../controllers/otp.controller";
import { POLICY_VERSION, recordRegistrationConsent } from "../services/registrationConsent";

const lookup = vi.hoisted(() => vi.fn());
vi.mock("../config/prisma", () => ({ prisma: { user: { findUnique: lookup } } }));
const body = { name: "Test", phone: "9000000000", password: "Test!12345", referralCode: "EXAMPLE", otp: "123456" };
const response = () => ({ status: vi.fn().mockReturnThis(), json: vi.fn() });

beforeEach(() => lookup.mockReset());
for (const handler of [register, verifyRegistrationOtp]) {
  it.each([
    {},
    { policyAccepted: false, policyVersion: POLICY_VERSION },
    { policyAccepted: "true", policyVersion: POLICY_VERSION },
    { policyAccepted: true },
    { policyAccepted: true, policyVersion: "obsolete" },
  ])(handler.name + " rejects invalid consent before account lookup", async fields => {
    const res = response();
    await handler({ body: { ...body, ...fields } } as Request, res as unknown as Response);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(lookup).not.toHaveBeenCalled();
  });

  it(handler.name + " accepts the current version and proceeds to account lookup", async () => {
    lookup.mockResolvedValueOnce({ id: "existing" });
    await handler({ body: { ...body, policyAccepted: true, policyVersion: POLICY_VERSION } } as Request,
      response() as unknown as Response);
    expect(lookup).toHaveBeenCalledOnce();
  });
}

it("records the account and version and propagates audit failures", async () => {
  const create = vi.fn().mockRejectedValue(new Error("audit unavailable"));
  const tx = { auditLog: { create } } as unknown as Parameters<typeof recordRegistrationConsent>[0];
  await expect(recordRegistrationConsent(tx, "new-account")).rejects.toThrow("audit unavailable");
  expect(create.mock.calls[0][0].data).toMatchObject({
    userId: "new-account", action: "REGISTRATION_POLICY_ACCEPTED", resource: POLICY_VERSION,
  });
});
