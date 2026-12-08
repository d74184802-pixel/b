import { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma";
import { Outcome } from "./resultQueue.service";
import { settleBetsForOutcome } from "./betSettlement.service";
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

export const finalizePublishedRound = async (
  outcome: Outcome,
  roundNumber: number,
  roundId: string
) => {
  const roundData = buildRoundWriteData(roundNumber, roundId, outcome);

  return prisma.$transaction(async tx => {
    const round = await tx.gameRound.upsert({
      where: { roundNumber },
      create: roundData,
      update: {},
    });
    if (round.roundId !== roundId || round.resultNumber !== outcome.number || round.resultColor !== outcome.color) {
      throw new Error("Round already recorded with another result");
    }
    await settleBetsForOutcome(tx, outcome, roundId);
    return round;
  }, { timeout: 120_000 });
};

export const savePublishedRound = async (outcome: Outcome) => {
  const roundNumber = getActiveRoundNumber();
  const roundId = getActiveRoundId();
  const round = await finalizePublishedRound(outcome, roundNumber, roundId);
  startNextActiveRound();

  return round;
};
