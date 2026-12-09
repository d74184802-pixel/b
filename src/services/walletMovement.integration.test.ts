import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { setWalletMovement } from "./walletMovement.service";
import { creditUserBalance, debitUserBalance, returnedWinnings } from "../utils/security/wallet";

const url = process.env.WALLET_LEDGER_TEST_DATABASE_URL;
it.skipIf(!url)("journals stake, payout and agent float atomically with their references", async () => {
  const target = new URL(url!);
  if (target.hostname !== "127.0.0.1" || target.pathname !== "/wallet_ledger_test" ||
      url !== process.env.DATABASE_URL) throw new Error("Expected isolated ledger test database");

  const { prisma } = await import("../config/prisma");
  const id = randomUUID();
  try {
    await prisma.user.create({ data: { id, name: id, phone: id, email: id + "@example.invalid",
      password: "unused", referralCode: id, balance: 839, withdrawableWinnings: 739 } });
    await prisma.agent.create({ data: { id, userId: id, name: id, phone: id, upiId: "fixture@bank" } });
    await prisma.$transaction(async tx => {
      await setWalletMovement(tx, "BET_STAKE", "fixture-bet");
      const debit = await debitUserBalance(tx, id, 300);
      await setWalletMovement(tx, "BET_PAYOUT", "fixture-bet");
      await creditUserBalance(tx, id, 540, returnedWinnings(300, debit.winningsStake, 540));
      await setWalletMovement(tx, "RECHARGE_COMMISSION", "fixture-recharge");
      await tx.agent.update({ where: { id }, data: { currentBalance: { increment: 12.5 } } });
    });
    await expect(prisma.$transaction(async tx => {
      await setWalletMovement(tx, "BET_PAYOUT", "fixture-bet");
      await creditUserBalance(tx, id, 540, 440);
    })).rejects.toThrow();
    const entries = await prisma.walletMovement.findMany({ where: { walletId: id }, orderBy: { id: "asc" } });
    expect(entries.map(e => [e.walletType, e.source, Number(e.balanceBefore), Number(e.balanceAfter),
      Number(e.winningsBefore), Number(e.winningsAfter)])).toEqual([
      ["USER", "ACCOUNT_OPENED", 0, 839, 0, 739],
      ["AGENT_FLOAT", "ACCOUNT_OPENED", 0, 0, 0, 0],
      ["USER", "BET_STAKE", 839, 539, 739, 539],
      ["USER", "BET_PAYOUT", 539, 1079, 539, 979],
      ["AGENT_FLOAT", "RECHARGE_COMMISSION", 0, 12.5, 0, 0],
    ]);
    expect((await prisma.user.findUniqueOrThrow({ where: { id } })).balance).toBe(1079);
  } finally {
    await prisma.$disconnect();
  }
});
