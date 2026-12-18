import { expect, it, vi } from "vitest";
import type { Response } from "express";
import type { AuthRequest } from "../middleware/auth.middleware";

vi.mock("../socket/socket", () => ({ emitWalletPaymentEvent: vi.fn() }));

// Requires a fresh, schema-initialized local database. Never use application credentials.
const url = process.env.COMMISSION_TEST_DATABASE_URL;
it.skipIf(!url)("pays each confirmed agent once and rolls back an unfunded approval", async () => {
  const target = new URL(url!);
  if (target.hostname !== "127.0.0.1" || target.pathname !== "/agent_commission_test" ||
      process.env.DATABASE_URL !== url) throw new Error("Expected isolated commission test database");
  const { prisma } = await import("../config/prisma");
  const { approveAddMoneyRequest } = await import("../controllers/addMoney.controller");
  const { approveWithdrawalRequest } = await import("../controllers/withdrawAgent.controller");
  const { treasuryWalletId } = await import("./agentCommission.service");
  async function invoke(handler: typeof approveAddMoneyRequest, request: unknown) {
    let status = 200;
    const response = { status(code: number) { status = code; return this; }, json() {} };
    await handler(request as AuthRequest, response as unknown as Response);
    return status;
  }
  try {
    const createUser = (id: string, role: "Agent" | "WITHDRAW_AGENT" | "USER") =>
      prisma.user.create({ data: { id, email: id + "@example.invalid", password: "unused", phone: id,
        name: id, role, referralCode: id } });
    const user = await createUser("customer", "USER");
    const seller = await createUser("seller", "Agent");
    const payer = await createUser("payer", "WITHDRAW_AGENT");
    const agent = await prisma.agent.create({ data: { userId: seller.id, name: seller.name, phone: seller.phone,
      upiId: "fixture@bank", currentBalance: 500 } });
    const recharge = await prisma.addMoneyRequest.create({ data: { requestId: "r500", transactionId: "utr500",
      userId: user.id, agentId: agent.id, amount: 500 } });
    const withdrawalData = { userId: user.id, withdrawalAgentId: payer.id, amount: 500, upiId: "fixture@bank",
      accountHolderName: "fixture", accountNumber: "fixture", ifscCode: "fixture", bankName: "fixture" };
    const withdrawal = await prisma.withdrawalRequest.create({ data: withdrawalData });
    await prisma.systemWallet.create({ data: { id: treasuryWalletId, balance: 25 } });
    const rechargeRequest = { params: { id: recharge.id }, addMoneyAgent: agent };
    const withdraw = (id: string) => invoke(approveWithdrawalRequest, { params: { id }, user: { userId: payer.id } });
    const treasury = () => prisma.systemWallet.findUniqueOrThrow({ where: { id: treasuryWalletId } });
    expect(await invoke(approveAddMoneyRequest, rechargeRequest)).toBe(200);
    expect((await treasury()).balance).toBe(12.5);
    expect((await prisma.agent.findUniqueOrThrow({ where: { id: agent.id } })).currentBalance).toBe(12.5);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).balance).toBe(500);
    expect(await invoke(approveAddMoneyRequest, rechargeRequest)).toBe(400);
    expect((await Promise.all([withdraw(withdrawal.id), withdraw(withdrawal.id)])).sort()).toEqual([200, 400]);
    expect((await treasury()).balance).toBe(0);
    const unfunded = await prisma.withdrawalRequest.create({ data: withdrawalData });
    const newer = await prisma.withdrawalRequest.create({
      data: { ...withdrawalData, createdAt: new Date(unfunded.createdAt.getTime() + 86400000) },
    });
    const blocked = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    await approveWithdrawalRequest(
      { params: { id: newer.id }, user: { userId: payer.id } } as unknown as AuthRequest,
      blocked as unknown as Response,
    );
    expect(blocked.status).toHaveBeenCalledWith(409);
    expect(blocked.json).toHaveBeenCalledWith({ message: "Approve your oldest pending withdrawal first." });
    expect(await withdraw(unfunded.id)).toBe(409);
    expect((await prisma.withdrawalRequest.findUniqueOrThrow({ where: { id: unfunded.id } })).status).toBe("PENDING");
    expect((await prisma.user.findUniqueOrThrow({ where: { id: payer.id } })).balance).toBe(512.5);
    expect(await prisma.systemWalletEntry.findMany({ where: {walletId: treasuryWalletId, kind: { not: "Wallet created" }}, orderBy: { id: "asc" }, select: { amount: true, balanceAfter: true } }))
      .toEqual([{ amount: -12.5, balanceAfter: 12.5 }, { amount: -12.5, balanceAfter: 0 }]);
    expect((await prisma.auditLog.findMany({ where: { action: "Agent commission" } })).map(a => a.resource).sort())
      .toEqual([recharge.id, withdrawal.id].sort());
  } finally {
    await prisma.$disconnect();
  }
}, 30000);
