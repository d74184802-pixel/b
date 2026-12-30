import { afterEach, describe, expect, it, vi } from "vitest";

const emitted: Array<Record<string, unknown>> = [];
vi.mock("../socket/socket", () => ({
  emitTimedOrder: (order: Record<string, unknown>) => {
    emitted.push(order);
  },
}));

import {
  ensureTimedFeedForRound,
  getTimedFeedOrders,
  stopTimedFeed,
} from "../services/timedFeed.service";

afterEach(() => {
  stopTimedFeed();
  emitted.length = 0;
  vi.useRealTimers();
});

describe("timedFeed.service", () => {
  it("seeds valid orders within 50-5000 amounts, matching masks, colours/numbers, and round timestamps", () => {
    vi.useFakeTimers();
    const startsAt = new Date("2026-12-30T10:00:00.000Z");
    const endsAt = new Date("2026-12-30T10:03:00.000Z");
    const lockAt = endsAt.getTime() - 5_000;
    vi.setSystemTime(new Date("2026-12-30T10:02:00.000Z"));

    for (const game of ["PARITY", "SAPRE"] as const) {
      ensureTimedFeedForRound(game, { id: `${game}-1`, startsAt, endsAt });
      const orders = getTimedFeedOrders(game, `${game}-1`);
      expect(orders.length).toBeGreaterThanOrEqual(24);
      expect(orders.length).toBeLessThanOrEqual(200);

      for (const order of orders) {
        expect(order.game).toBe(game);
        expect(order.roundId).toBe(`${game}-1`);
        expect(order.user).toMatch(/^\*\*\*\d{3}$/);
        expect(order.amount).toBeGreaterThanOrEqual(50);
        expect(order.amount).toBeLessThanOrEqual(5000);
        expect(order.isMe).toBe(false);
        expect(order.status).toBe("PENDING");
        const ts = Date.parse(order.createdAt);
        expect(ts).toBeGreaterThanOrEqual(startsAt.getTime());
        expect(ts).toBeLessThanOrEqual(lockAt);

        if (order.number !== null) {
          expect(order.number).toBeGreaterThanOrEqual(0);
          expect(order.number).toBeLessThanOrEqual(9);
          expect(order.color).toBeNull();
        } else {
          expect(["RED", "GREEN", "VIOLET"]).toContain(order.color);
        }
      }
    }
  });

  it("streams live timed:order updates during open betting and stops at the final 5s lock", async () => {
    vi.useFakeTimers();
    const startsAt = new Date("2026-12-30T10:00:00.000Z");
    const endsAt = new Date("2026-12-30T10:02:00.000Z");
    vi.setSystemTime(new Date("2026-12-30T10:00:05.000Z"));

    ensureTimedFeedForRound("SAPRE", { id: "SAPRE-42", startsAt, endsAt });
    const initialCount = getTimedFeedOrders("SAPRE", "SAPRE-42").length;

    await vi.advanceTimersByTimeAsync(15_000);
    expect(emitted.length).toBeGreaterThan(0);
    expect(getTimedFeedOrders("SAPRE", "SAPRE-42").length).toBe(
      initialCount + emitted.length
    );

    // Advance into the final 5-second lock window and ensure no further orders emit.
    const countBeforeLock = emitted.length;
    vi.setSystemTime(new Date("2026-12-30T10:01:56.000Z"));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(emitted.length).toBe(countBeforeLock);
  });

  it("does not exceed 200 orders per round over a full round", async () => {
    vi.useFakeTimers();
    const startsAt = new Date("2026-12-30T10:00:00.000Z");
    const endsAt = new Date("2026-12-30T10:03:00.000Z");
    vi.setSystemTime(startsAt);

    ensureTimedFeedForRound("PARITY", { id: "PARITY-77", startsAt, endsAt });
    await vi.advanceTimersByTimeAsync(175_000);

    const orders = getTimedFeedOrders("PARITY", "PARITY-77");
    expect(orders.length).toBeGreaterThanOrEqual(50);
    expect(orders.length).toBeLessThanOrEqual(200);
  });
});
