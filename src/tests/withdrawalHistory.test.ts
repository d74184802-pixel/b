import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Response } from "express";
import type { AuthRequest } from "../middleware/auth.middleware";

const mocks = vi.hoisted(() => ({ findMany: vi.fn() }));
vi.mock("../config/prisma", () => ({ prisma: { withdrawalRequest: { findMany: mocks.findMany } } }));

import { getWithdrawalHistory } from "../controllers/wallet.controller";

describe("withdrawal history", () => {
  const response = () => ({ status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis() });

  beforeEach(() => { mocks.findMany.mockReset(); });

  it("returns only the authenticated user's records, newest first", async () => {
    const createdAt = new Date("2026-12-02T12:00:00Z");
    mocks.findMany.mockResolvedValue([{ id: "withdrawal-1", amount: 500, status: "APPROVED", upiId: "test@upi", rejectionReason: null, createdAt, withdrawalAgent: { name: "Agent" } }]);
    const req = { user: { userId: "user-1" }, query: { userId: "other-user" } } as unknown as AuthRequest;
    const res = response();
    await getWithdrawalHistory(req, res as unknown as Response);
    expect(mocks.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: "user-1" }, orderBy: { createdAt: "desc" }, take: 100 }));
    expect(res.json).toHaveBeenCalledWith([{ id: "withdrawal-1", amount: 500, status: "APPROVED", upiId: "test@upi", rejectionReason: null, createdAt, agentName: "Agent" }]);
  });

  it("rejects unauthenticated requests without querying", async () => {
    const res = response();
    await getWithdrawalHistory({} as AuthRequest, res as unknown as Response);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(mocks.findMany).not.toHaveBeenCalled();
  });

  it("returns a safe error when history cannot be loaded", async () => {
    mocks.findMany.mockRejectedValue(new Error("database details"));
    const res = response();
    await getWithdrawalHistory({ user: { userId: "user-1" } } as AuthRequest, res as unknown as Response);
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ message: "Unable to load withdrawal records" });
  });
});
