import type { AviatorRoundRecord } from "../../utils/aviator/aviator.types";

let cachedRound: AviatorRoundRecord | null = null;

export const getCachedAviatorRound = (): AviatorRoundRecord | null => cachedRound;

export const setCachedAviatorRound = (round: AviatorRoundRecord | null): void => {
  cachedRound = round;
};
