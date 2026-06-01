import { AVIATOR_GROWTH_RATE } from "./aviator.constants";

export function multiplierAtElapsedMs(elapsedMs: number): number {
  const value = Math.exp(AVIATOR_GROWTH_RATE * Math.max(0, elapsedMs));
  return Math.floor(value * 100) / 100;
}

export function sampleCrashPoint(): number {
  const r = Math.random();

  if (r < 0.03) {
    return 1;
  }

  const point = 0.97 / (1 - Math.min(0.985, r));
  return Math.max(1, Math.min(100, Math.floor(point * 100) / 100));
}

export function computePayout(amount: number, multiplier: number): number {
  return Math.floor(amount * multiplier);
}

export function createAviatorRoundId(): string {
  const compact = new Date().toISOString().slice(2, 10).replace(/-/g, "");
  const suffix = Math.floor(10_000 + Math.random() * 89_999);

  return `AV-${compact}-${suffix}`;
}
