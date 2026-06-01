import type { PublicAviatorCashout } from "../../utils/aviator/aviator.types";
import { AVIATOR_LIVE_CASHOUTS_LIMIT } from "../../utils/aviator/aviator.constants";
import { emitAviatorCashout } from "../../socket/aviatorSocket";

const liveCashouts: PublicAviatorCashout[] = [];

export const getLiveCashouts = (): PublicAviatorCashout[] => [...liveCashouts];

export const pushLiveCashout = (item: PublicAviatorCashout): void => {
  liveCashouts.unshift(item);

  if (liveCashouts.length > AVIATOR_LIVE_CASHOUTS_LIMIT) {
    liveCashouts.length = AVIATOR_LIVE_CASHOUTS_LIMIT;
  }

  emitAviatorCashout(item);
};
