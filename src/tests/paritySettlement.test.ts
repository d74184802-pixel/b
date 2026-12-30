import { beforeEach, expect, it, vi } from "vitest";
import { BetType } from "@prisma/client";
import { startTimedGames } from "../routes/timedGames.routes";

const db = vi.hoisted(() => {
  const draws = new Map<string, number>();
  const pendingBets = new Map<
    string,
    Array<{
      id: string;
      userId: string;
      type: BetType;
      color: string | null;
      number: number | null;
      amount: number;
      winningsStake: number | null;
      status: string;
    }>
  >();
  let walletBalance = 1;
  const auditLogs: Array<Record<string, unknown>> = [];
  const rounds = {
    createMany: vi.fn(),
    findMany: vi.fn(),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    findUniqueOrThrow: vi.fn(({ where }) => ({
      game: "PARITY",
      resultNumber: draws.get(where.id),
      endsAt: new Date(),
    })),
    update: vi.fn(),
  };
  const tx = {
    timedColorRound: { ...rounds, findMany: vi.fn().mockResolvedValue([]) },
    systemWallet: {
      findUniqueOrThrow: vi.fn(() => Promise.resolve({ balance: walletBalance })),
    },
    bet: {
      findMany: vi.fn(({ where }) =>
        Promise.resolve(pendingBets.get(where.roundId) ?? [])
      ),
      update: vi.fn(),
    },
    user: {
      findUnique: vi.fn().mockResolvedValue({ referredById: null }),
      update: vi.fn(),
    },
    auditLog: {
      create: vi.fn(({ data }) => {
        auditLogs.push(data);
        return Promise.resolve(data);
      }),
    },
    $queryRaw: vi.fn((sql: TemplateStringsArray, id: string) => {
      const text = sql.join("");
      if (text.includes('"TimedColorRound"')) {
        const resultNumber = draws.get(id);
        return Promise.resolve(
          resultNumber === undefined ? [] : [{ resultNumber }]
        );
      }
      if (text.includes('"SystemWallet"')) {
        return Promise.resolve([{ balance: walletBalance }]);
      }
      return Promise.resolve([]);
    }),
    $executeRaw: vi.fn(
      (sql: TemplateStringsArray, n: number, _color: string, id: string, expected?: number) => {
        const text = sql.join("");
        if (text.includes('"resultNumber" =')) {
          if (expected !== undefined && draws.get(id) !== expected) {
            return Promise.resolve(0);
          }
          draws.set(id, n);
          return Promise.resolve(1);
        }
        return Promise.resolve(0);
      }
    ),
  };
  return {
    draws,
    pendingBets,
    auditLogs,
    rounds,
    tx,
    setWalletBalance: (value: number) => {
      walletBalance = value;
    },
    emit: vi.fn(),
    adjust: vi.fn(),
    prisma: {
      timedColorRound: rounds,
      $transaction: (run: (t: typeof tx) => unknown) => run(tx),
      $executeRaw: (sql: TemplateStringsArray, n: number, _color: string, id: string) => {
        if (!sql.join("").includes('"resultNumber" IS NULL') || !draws.has(id)) {
          draws.set(id, n);
        }
      },
    },
  };
});

vi.mock("../config/prisma", () => ({ prisma: db.prisma }));
vi.mock("../socket/socket", () => ({
  emitParityChange: db.emit,
  emitTimedChanged: (_game: string, kind: string) => db.emit(kind),
  emitTimedResult: vi.fn(),
}));
vi.mock("../services/timedColorControl.service", () => ({
  getTimedFollowQueue: vi.fn().mockResolvedValue(false),
}));
vi.mock("../services/timedFeed.service", () => ({
  ensureTimedFeedForRound: vi.fn(),
  getTimedFeedOrders: vi.fn().mockReturnValue([]),
}));
vi.mock("../middleware/auth.middleware", () => ({ authMiddleware: vi.fn() }));
vi.mock("../middleware/rateLimit.middleware", () => ({ betRateLimiter: vi.fn() }));
vi.mock("../services/systemWallet.service", () => ({
  getSystemWalletId: () => "house-wallet-parity",
  adjustSystemWallet: db.adjust,
}));
vi.mock("../services/betSettlement.service", async () => {
  const actual = await vi.importActual<typeof import("../services/betSettlement.service")>(
    "../services/betSettlement.service"
  );
  return { calculateWinAmount: actual.calculateWinAmount };
});
vi.mock("../services/referralCommission.service", async () => {
  const actual = await vi.importActual<
    typeof import("../services/referralCommission.service")
  >("../services/referralCommission.service");
  return {
    calculatePlatformFee: actual.calculatePlatformFee,
    getReferralUplines: actual.getReferralUplines,
    splitReferralFee: actual.splitReferralFee,
    distributeReferralCommission: vi.fn(),
  };
});
vi.mock("../services/patternEngine.service", () => ({}));
vi.mock("../services/riskAnalysis.service", () => ({}));
vi.mock("../services/walletMovement.service", () => ({ setWalletMovement: vi.fn() }));
vi.mock("../utils/security/wallet", () => ({ returnedWinnings: vi.fn(() => 0) }));

beforeEach(() => {
  vi.clearAllMocks();
  db.draws.clear();
  db.pendingBets.clear();
  db.auditLogs.length = 0;
  db.setWalletBalance(1);
});

it("keeps the original draw on retry and processes the following scheduled round", async () => {
  db.draws.set("PARITY-2", 5);
  db.rounds.findMany
    .mockResolvedValueOnce([
      { id: "PARITY-1", game: "PARITY" },
      { id: "PARITY-2", game: "PARITY" },
    ])
    .mockResolvedValue([{ id: "PARITY-1", game: "PARITY" }]);
  db.adjust.mockRejectedValueOnce(new Error("wallet unavailable")).mockResolvedValue(undefined);

  vi.useFakeTimers();
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    startTimedGames();
    await vi.advanceTimersByTimeAsync(1);
    const draw = db.draws.get("PARITY-1");
    expect(draw).toBeTypeOf("number");
    expect(db.rounds.update.mock.calls[0][0].data.resultNumber).toBe(5);
    expect(db.emit).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(3000);
    expect(db.rounds.update.mock.calls[1][0].data.resultNumber).toBe(draw);
    expect(db.emit).toHaveBeenCalledTimes(2);
    expect(db.auditLogs).toHaveLength(0);
  } finally {
    log.mockRestore();
    vi.useRealTimers();
  }
});

it("overrides a locked result when wallet funds are insufficient and keeps the changed result on retry", async () => {
  db.draws.set("PARITY-99", 2); // locked on RED
  db.setWalletBalance(0);
  db.pendingBets.set("PARITY-99", [
    {
      id: "bet-1",
      userId: "u1",
      type: BetType.COLOR,
      color: "RED",
      number: null,
      amount: 100,
      winningsStake: 0,
      status: "PENDING",
    },
    {
      id: "bet-2",
      userId: "u2",
      type: BetType.COLOR,
      color: "GREEN",
      number: null,
      amount: 50,
      winningsStake: 0,
      status: "PENDING",
    },
  ]);
  db.rounds.findMany.mockResolvedValue([{ id: "PARITY-99", game: "PARITY" }]);
  db.adjust.mockRejectedValueOnce(new Error("transient db error")).mockResolvedValue(undefined);

  vi.useFakeTimers();
  const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
  const warnLog = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    startTimedGames();
    await vi.advanceTimersByTimeAsync(1);

    // Override persisted before payout failed transiently.
    const changedResult = db.draws.get("PARITY-99");
    expect([0, 5]).toContain(changedResult);
    expect(db.auditLogs).toHaveLength(1);
    expect(db.auditLogs[0]).toMatchObject({
      role: "SYSTEM",
      action: "PARITY_WALLET_OVERRIDE",
      resource: "PARITY-99",
    });

    // Retry settles with the exact same changed winning result and no duplicate audit log.
    await vi.advanceTimersByTimeAsync(3000);
    expect(db.rounds.update).toHaveBeenCalledTimes(1);
    expect(db.rounds.update.mock.calls[0][0].data).toMatchObject({
      resultNumber: changedResult,
      resultColor: "VIOLET",
    });
    expect(db.auditLogs).toHaveLength(1);
    expect(db.emit).toHaveBeenCalledWith("settlement");
  } finally {
    errorLog.mockRestore();
    warnLog.mockRestore();
    vi.useRealTimers();
  }
});
