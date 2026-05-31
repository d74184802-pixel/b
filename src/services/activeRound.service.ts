import {
  APP_SETTING_KEYS,
  getAppSetting,
  setAppSetting,
} from "./appSetting.service";
import { buildCanonicalRoundId } from "../utils/roundId";
import {
  getNextRoundNumber,
  isRoundNumberCompleted,
} from "./roundHistory.service";

const ROUND_DURATION_SECONDS = 30;
export const LOCK_BEFORE_END_SECONDS = 5;
export const RESULT_DISPLAY_MS = 1000;

let activeRoundNumber = 1;
let activeRoundId = "";
let roundStartedAt = Date.now();
let currentTimer = ROUND_DURATION_SECONDS;
let roundPhase: "betting" | "locked" | "result" = "betting";

type PersistedActiveRound = {
  roundNumber: number;
  roundId: string;
  roundStartedAt: string;
  currentTimer: number;
  roundPhase: "betting" | "locked" | "result";
};

/** @deprecated Use buildCanonicalRoundId from ../utils/roundId */
export function generateRoundId(
  roundNumber: number,
  date: Date = new Date()
): string {
  return buildCanonicalRoundId(roundNumber, date);
}

export function getActiveRoundId(): string {
  return activeRoundId;
}

const syncRoundIdFromStartTime = (): void => {
  activeRoundId = buildCanonicalRoundId(
    activeRoundNumber,
    new Date(roundStartedAt)
  );
};

const recalculateTimerFromStart = (): void => {
  const elapsedSeconds = Math.floor((Date.now() - roundStartedAt) / 1000);
  currentTimer = Math.max(0, ROUND_DURATION_SECONDS - elapsedSeconds);

  if (roundPhase === "result") {
    currentTimer = 0;
    return;
  }

  if (currentTimer <= 0) {
    roundPhase = "locked";
    return;
  }

  roundPhase =
    currentTimer <= LOCK_BEFORE_END_SECONDS ? "locked" : "betting";
};

const persistActiveRoundState = async (): Promise<void> => {
  const payload: PersistedActiveRound = {
    roundNumber: activeRoundNumber,
    roundId: activeRoundId,
    roundStartedAt: new Date(roundStartedAt).toISOString(),
    currentTimer,
    roundPhase,
  };

  await setAppSetting(APP_SETTING_KEYS.activeRoundState, JSON.stringify(payload));
};

const loadPersistedActiveRound = async (): Promise<PersistedActiveRound | null> => {
  const raw = await getAppSetting(APP_SETTING_KEYS.activeRoundState);

  if (!raw) {
    return null;
  }

  try {
    return JSON.parse(raw) as PersistedActiveRound;
  } catch {
    return null;
  }
};

export async function initializeActiveRound(): Promise<void> {
  const nextRoundNumber = await getNextRoundNumber();
  const persisted = await loadPersistedActiveRound();

  if (persisted?.roundNumber && persisted.roundStartedAt) {
    const persistedCompleted = await isRoundNumberCompleted(
      persisted.roundNumber
    );

    if (
      !persistedCompleted &&
      persisted.roundNumber >= nextRoundNumber - 1
    ) {
      activeRoundNumber = persisted.roundNumber;
      roundStartedAt = new Date(persisted.roundStartedAt).getTime();
      roundPhase = persisted.roundPhase ?? "betting";
      syncRoundIdFromStartTime();
      recalculateTimerFromStart();
      await persistActiveRoundState();
      return;
    }
  }

  activeRoundNumber = nextRoundNumber;
  roundStartedAt = Date.now();
  roundPhase = "betting";
  currentTimer = ROUND_DURATION_SECONDS;
  syncRoundIdFromStartTime();
  await persistActiveRoundState();
}

export function getActiveRoundNumber(): number {
  return activeRoundNumber;
}

export function setCurrentTimer(timer: number): void {
  currentTimer = timer;

  if (roundPhase === "result") {
    return;
  }

  if (timer <= 0) {
    roundPhase = "locked";
    return;
  }

  roundPhase = timer <= LOCK_BEFORE_END_SECONDS ? "locked" : "betting";
}

export function enterResultDisplayPhase(): void {
  roundPhase = "result";
  currentTimer = 0;
}

export function getRoundPhase(): "betting" | "locked" | "result" {
  return roundPhase;
}

export function getCurrentTimer(): number {
  return currentTimer;
}

export function getActiveRoundPayload() {
  const startsAt = new Date(roundStartedAt).toISOString();
  const endsAt = new Date(roundStartedAt + ROUND_DURATION_SECONDS * 1000).toISOString();
  const phase =
    roundPhase === "result"
      ? "result"
      : currentTimer <= LOCK_BEFORE_END_SECONDS
        ? "locked"
        : "betting";

  return {
    id: activeRoundId,
    roundId: activeRoundId,
    roundNumber: activeRoundNumber,
    startsAt,
    endsAt,
    phase,
    timer: currentTimer,
  };
}

export function startNextActiveRound(): void {
  activeRoundNumber += 1;
  roundStartedAt = Date.now();
  currentTimer = ROUND_DURATION_SECONDS;
  roundPhase = "betting";
  syncRoundIdFromStartTime();
  void persistActiveRoundState();
}

export const captureActiveRoundSnapshot = () => ({
  roundId: activeRoundId,
  roundNumber: activeRoundNumber,
  startedAt: new Date(roundStartedAt).toISOString(),
});
