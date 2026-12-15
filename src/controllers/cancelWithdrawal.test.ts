import { expect, it, vi } from "vitest";
import type { Response } from "express";
import type { AuthRequest } from "../middleware/auth.middleware";
import { cancelWithdrawalRequest } from "./wallet.controller";

const tx = vi.hoisted(() => ({
  withdrawalRequest: { updateManyAndReturn: vi.fn() },
  user: { update: vi.fn() },
  auditLog: { create: vi.fn() },
  $executeRaw: vi.fn(),
}));
vi.mock("../config/prisma", () => ({
  prisma: { $transaction: (run: (client: typeof tx) => unknown) => run(tx) },
}));
vi.mock("../services/referral.service", () => ({}));

async function cancel() {
  const req = { params: { id: "w1" }, user: { userId: "owner" } } as unknown as AuthRequest;
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
  await cancelWithdrawalRequest(req, res as unknown as Response);
  return res;
}

it("requires an owned, pending, unpaid withdrawal and does nothing when no row matches", async () => {
  tx.withdrawalRequest.updateManyAndReturn.mockResolvedValueOnce([]);
  expect((await cancel()).status).toHaveBeenCalledWith(409);
  expect(tx.withdrawalRequest.updateManyAndReturn).toHaveBeenCalledWith(expect.objectContaining({
    where: { id: "w1", userId: "owner", status: "PENDING", paymentConfirmed: false },
    data: { status: "CANCELLED" },
  }));
  expect(tx.user.update).not.toHaveBeenCalled();
  expect(tx.auditLog.create).not.toHaveBeenCalled();
});

it("refunds only the winning portion originally debited and does not refund a retry", async () => {
  tx.withdrawalRequest.updateManyAndReturn
    .mockResolvedValueOnce([{ amount: 500, winningsDebited: 350 }])
    .mockResolvedValueOnce([]);
  tx.user.update.mockResolvedValueOnce({ balance: 600 });
  expect((await cancel()).json).toHaveBeenCalledWith({ balance: 600 });
  expect((await cancel()).status).toHaveBeenCalledWith(409);
  expect(tx.user.update).toHaveBeenCalledTimes(1);
  expect(tx.user.update).toHaveBeenCalledWith(expect.objectContaining({
    where: { id: "owner" },
    data: { balance: { increment: 500 }, withdrawableWinnings: { increment: 350 } },
  }));
  expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
});
