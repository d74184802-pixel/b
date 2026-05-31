import { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma";
import { Outcome } from "./resultQueue.service";
import { settleBetsForOutcome } from "./betSettlement.service";
import { applySystemWalletSettlement } from "./riskAnalysis.service";
import {
  getActiveRoundId,
  getActiveRoundNumber,
  startNextActiveRound,
} from "./activeRound.service";

const buildRoundWriteData = (
  roundNumber: number,
  roundId: string,
  outcome: Outcome
): Prisma.GameRoundUncheckedCreateInput =>
  ({
    roundNumber,
    roundId,
    resultNumber: outcome.number,
    resultColor: outcome.color,
    selectedResult: outcome.color,
    patternFamily: outcome.patternFamily ?? null,
    patternPosition: outcome.patternPosition ?? null,
    overridden: outcome.overridden ?? false,
    overrideReason: outcome.overrideReason ?? null,
    status: "COMPLETED",
  }) as Prisma.GameRoundUncheckedCreateInput;

export const savePublishedRound = async (outcome: Outcome) => {
  const roundNumber = getActiveRoundNumber();
  const roundId = getActiveRoundId();
  const roundData = buildRoundWriteData(roundNumber, roundId, outcome);

  const round = await prisma.gameRound.upsert({
    where: { roundId: roundId || "" },
    create: roundData,
    update: roundData,
  });

  await applySystemWalletSettlement(outcome, roundId);
  await settleBetsForOutcome(outcome, roundId);
  startNextActiveRound();

  return round;
};
