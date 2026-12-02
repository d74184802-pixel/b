import { beforeEach, describe, expect, it, vi } from "vitest";
import { Role } from "@prisma/client";
import type { Response } from "express";
import type { AuthRequest } from "../middleware/auth.middleware";

const mocks = vi.hoisted(() => ({ findUnique: vi.fn(), canTransfer: vi.fn(), assertAllowed: vi.fn() }));
vi.mock("../config/prisma", () => ({ prisma: { user: { findUnique: mocks.findUnique } } }));
vi.mock("../services/transfer.service", () => ({
  canRolePerformTransfers: mocks.canTransfer,
  assertTransferAllowed: mocks.assertAllowed,
  getAllowedRolePairsForPerformer: vi.fn(),
  getTransferRules: vi.fn(),
  TransferForbiddenError: class extends Error {},
}));

import { lookupTransferRecipient } from "../controllers/transfer.controller";

describe("transfer recipient lookup", () => {
  const sender = { id: "sender-cuid", name: "Sender", phone: "1", role: Role.Agent, balance: 10 };
  const recipient = { id: "recipient-cuid", publicId: 100001, name: "Recipient", phone: "2", role: Role.USER, balance: 0 };
  const response = () => {
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis() };
    return res;
  };
  const request = (userId: string) => ({ user: { userId: sender.id, role: Role.Agent }, params: { userId } }) as unknown as AuthRequest;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.canTransfer.mockResolvedValue(true);
    mocks.assertAllowed.mockResolvedValue(undefined);
    mocks.findUnique.mockResolvedValueOnce(sender).mockResolvedValueOnce(recipient);
  });

  it("resolves a public number while retaining the internal ID for transfers", async () => {
    const res = response();
    await lookupTransferRecipient(request("100001"), res as unknown as Response);
    expect(mocks.findUnique).toHaveBeenNthCalledWith(2, expect.objectContaining({ where: { publicId: 100001 } }));
    expect(res.json).toHaveBeenCalledWith({ user: recipient });
  });

  it("continues to resolve existing internal IDs", async () => {
    const res = response();
    await lookupTransferRecipient(request("recipient-cuid"), res as unknown as Response);
    expect(mocks.findUnique).toHaveBeenNthCalledWith(2, expect.objectContaining({ where: { id: "recipient-cuid" } }));
    expect(res.json).toHaveBeenCalledWith({ user: recipient });
  });

  it("rejects numeric IDs outside the database range", async () => {
    const res = response();
    await lookupTransferRecipient(request("2147483648"), res as unknown as Response);
    expect(res.status).toHaveBeenCalledWith(404);
    expect(mocks.findUnique).toHaveBeenCalledTimes(1);
  });
});
