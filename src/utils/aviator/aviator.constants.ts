export const AVIATOR_BETTING_SECONDS = 10;
export const AVIATOR_COOLDOWN_SECONDS = 3;
export const AVIATOR_MIN_BET = 10;
export const AVIATOR_MAX_BET = 50_000;
export const AVIATOR_MIN_AUTO_CASHOUT = 1.01;
export const AVIATOR_MAX_AUTO_CASHOUT = 100;
export const AVIATOR_GROWTH_RATE = 0.000085;
export const AVIATOR_LOOP_INTERVAL_MS = 100;
export const AVIATOR_HISTORY_DEFAULT_LIMIT = 20;
export const AVIATOR_RECENT_CRASHES_LIMIT = 12;
export const AVIATOR_LIVE_CASHOUTS_LIMIT = 15;
export const AVIATOR_HIGH_PAYOUT_AUDIT_THRESHOLD = 10_000;

export const APP_SETTING_KEYS = {
  aviatorActiveRoundId: "aviator_active_round_id",
  aviatorPaused: "aviator_paused",
  aviatorForcedCrash: "aviator_forced_crash",
} as const;
