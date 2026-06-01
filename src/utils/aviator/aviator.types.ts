export type AviatorPhase = "betting" | "flying" | "crashed" | "cooldown";

export type AviatorBetStatus =
  | "pending"
  | "active"
  | "cashed_out"
  | "lost"
  | "cancelled";

export type AviatorBetSlot = 1 | 2;

export type AviatorRoundRecord = {
  id: string;
  roundNumber: number;
  phase: string;
  bettingEndsAt: Date;
  flyingStartedAt: Date | null;
  crashedAt: Date | null;
  crashPoint: number | null;
};

export type AviatorBetRecord = {
  id: string;
  userId: string;
  roundId: string;
  slot: number;
  amount: number;
  autoCashOut: number | null;
  status: string;
  cashOutMultiplier: number | null;
  payout: number;
  placedAt: Date;
  settledAt: Date | null;
};

export type PublicAviatorRound = {
  id: string;
  roundNumber: number;
  phase: AviatorPhase;
  bettingEndsAt: string;
  flyingStartedAt?: string;
  crashedAt?: string;
  crashPoint?: number | null;
  currentMultiplier: number;
  serverTime: string;
};

export type PublicAviatorBet = {
  id: string;
  roundId: string;
  slot: AviatorBetSlot;
  amount: number;
  autoCashOut?: number | null;
  status: AviatorBetStatus;
  cashOutMultiplier?: number | null;
  payout: number;
  placedAt: string;
};

export type PublicAviatorCashout = {
  id: string;
  player: string;
  multiplier: number;
  winAmount: number;
  slot?: AviatorBetSlot;
};

export type AviatorCrashHistoryItem = {
  roundId: string;
  roundNumber?: number;
  crashPoint: number;
  settledAt: string;
};
