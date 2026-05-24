import { prisma } from "../config/prisma";

const ROUND_DURATION_SECONDS = 30;
const LOCK_BEFORE_END_SECONDS = 5;

let activeRoundNumber = 1;
let activeRoundId = "";
let roundStartedAt = Date.now();
let currentTimer = ROUND_DURATION_SECONDS;

/** BW-{YYMMDD}-{roundNumber padded to 5 digits}, e.g. BW-260524-00293 */
export function generateRoundId(
  roundNumber: number,
  date: Date = new Date()
): string {
  const yy = String(date.getFullYear()).slice(-2);
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  const sequence = String(roundNumber).padStart(5, "0");

  return `BW-${yy}${mm}${dd}-${sequence}`;
}

export function getActiveRoundId(): string {
  return activeRoundId;
}

export async function initializeActiveRound(): Promise<void> {
  const latest = await prisma.gameRound.findFirst({
    orderBy: { roundNumber: "desc" },
    select: { roundNumber: true },
  });

  activeRoundNumber = (latest?.roundNumber ?? 0) + 1;
  activeRoundId = generateRoundId(activeRoundNumber);
  roundStartedAt = Date.now();
  currentTimer = ROUND_DURATION_SECONDS;
}

export function getActiveRoundNumber(): number {
  return activeRoundNumber;
}

export function setCurrentTimer(timer: number): void {
  currentTimer = timer;
}

export function getCurrentTimer(): number {
  return currentTimer;
}

export function getActiveRoundPayload() {
  const startsAt = new Date(roundStartedAt).toISOString();
  const endsAt = new Date(roundStartedAt + ROUND_DURATION_SECONDS * 1000).toISOString();
  const phase = currentTimer <= LOCK_BEFORE_END_SECONDS ? "locked" : "betting";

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
  activeRoundId = generateRoundId(activeRoundNumber);
  roundStartedAt = Date.now();
  currentTimer = ROUND_DURATION_SECONDS;
}
