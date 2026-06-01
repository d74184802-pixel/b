import { prisma } from "../../config/prisma";
import { toPublicRound } from "../../utils/aviator/aviatorPresentation";
import type { PublicAviatorCashout } from "../../utils/aviator/aviator.types";
import { getLiveCashouts } from "./aviatorLiveFeed.service";
import { getUserBetsForRound } from "./aviatorBet.service";
import {
  getActiveRound,
  getRecentCrashes,
} from "./aviatorRound.service";

export const buildAviatorGameState = async (userId: string) => {
  const [round, recentCrashes, user] = await Promise.all([
    getActiveRound(),
    getRecentCrashes(),
    prisma.user.findUnique({
      where: { id: userId },
      select: { balance: true },
    }),
  ]);

  const myBets = round ? await getUserBetsForRound(userId, round.id) : [];
  const liveCashouts: PublicAviatorCashout[] = getLiveCashouts();

  return {
    round: round ? toPublicRound(round) : null,
    myBets,
    recentCrashes,
    liveCashouts,
    updatedBalance: user?.balance ?? 0,
  };
};
