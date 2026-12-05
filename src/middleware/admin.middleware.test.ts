import { randomBytes } from "node:crypto";
import type { Response } from "express";
import { Role } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "../config/prisma";
import { signAccessToken, signSocketTicket } from "../utils/security/jwt";
import { adminMiddleware } from "./admin.middleware";
import type { AuthRequest } from "./auth.middleware";

vi.mock("../config/prisma", () => ({ prisma: { user: { findUnique: vi.fn() } } }));
beforeAll(() => vi.stubEnv("JWT_SECRET", randomBytes(32).toString("hex")));
afterAll(() => vi.unstubAllEnvs());

describe("admin API access", () => {
  it.each([
    [Role.USER, false, 1, 403],
    [Role.ADMIN, false, 1, 403],
    [Role.ADMIN, true, 2, 401],
    [Role.ADMIN, true, 1, 204],
  ] as const)("role %s, verification %s, database version %i", async (role, verified, version, expected) => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: "fixture", role, accountStatus: "ACTIVE", tokenVersion: version,
    } as Awaited<ReturnType<typeof prisma.user.findUnique>>);
    const token = signAccessToken({ userId: "fixture", role, tokenVersion: 1, adminVerified: verified });
    expect(await statusFor(token)).toBe(expected);
  });

  it("requires a session and rejects socket-only tickets", async () => {
    expect(await statusFor("")).toBe(401);
    expect(await statusFor(signSocketTicket({ userId: "fixture", role: Role.ADMIN, tokenVersion: 1, adminVerified: true }))).toBe(401);
  });
});

async function statusFor(token: string) {
  const req = { method: "GET", headers: { cookie: "fw_session=" + token } } as AuthRequest;
  let status = 0;
  const res = {
    status(code: number) { status = code; return this; },
    json() {}, set() {},
  } as unknown as Response;
  await adminMiddleware(req, res, () => { status = 204; });
  return status;
}