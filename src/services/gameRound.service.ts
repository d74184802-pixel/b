import { prisma } from "../config/prisma";
import { Outcome } from "./resultQueue.service";
import { settleBetsForOutcome } from "./betSettlement.service";
import { applySystemWalletSettlement } from "./riskAnalysis.service";
import {
  getActiveRoundId,
  getActiveRoundNumber,
  startNextActiveRound,
} from "./activeRound.service";

export const savePublishedRound = async (outcome: Outcome) => {
  const roundNumber = getActiveRoundNumber();
  const roundId = getActiveRoundId();

  const round = await prisma.gameRound.upsert({
    where: { roundId: roundId || "" },
    create: {
      roundNumber,
      roundId,
      resultNumber: outcome.number,
      resultColor: outcome.colors.join(","),
      status: "COMPLETED",
    },
    update: {
      resultNumber: outcome.number,
      resultColor: outcome.colors.join(","),
      status: "COMPLETED",
    },
  });

  await applySystemWalletSettlement(outcome, roundId);
  await settleBetsForOutcome(outcome, roundId);
  startNextActiveRound();

  return round;
};
