/** Scheduling rules for the longer color games. All boundaries use UTC epoch time. */
export const TIMED_COLOR_DURATIONS_MS = {
  PARITY: 180_000,
  SAPRE: 120_000,
} as const;

export type TimedColorGame = keyof typeof TIMED_COLOR_DURATIONS_MS;
export const TIMED_COLOR_LOCK_MS = 5_000;

export function getTimedColorRound(game: TimedColorGame, nowMs: number) {
  if (!Number.isSafeInteger(nowMs) || nowMs < 0) {
    throw new RangeError("Invalid round time");
  }

  const duration = TIMED_COLOR_DURATIONS_MS[game];
  if (!duration) {
    throw new RangeError("Invalid timed color game");
  }
  const period = Math.floor(nowMs / duration);
  const startsAt = period * duration;
  const endsAt = startsAt + duration;
  return {
    id: `${game}-${period}`,
    game,
    startsAt: new Date(startsAt),
    endsAt: new Date(endsAt),
    isLocked: nowMs >= endsAt - TIMED_COLOR_LOCK_MS,
  };
}
