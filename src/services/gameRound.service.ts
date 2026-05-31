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

export const finalizePublishedRound = async (
  outcome: Outcome,
  roundNumber: number,
  roundId: string
) => {
  const roundData = buildRoundWriteData(roundNumber, roundId, outcome);

  const existing = await prisma.gameRound.findFirst({
    where: { roundNumber },
    select: { id: true },
  });

  const round = existing
    ? await prisma.gameRound.update({
        where: { id: existing.id },
        data: roundData,
      })
    : await prisma.gameRound.create({
        data: roundData,
      });

  await applySystemWalletSettlement(outcome, roundId);
  await settleBetsForOutcome(outcome, roundId);

  return round;
};

export const savePublishedRound = async (outcome: Outcome) => {
  const roundNumber = getActiveRoundNumber();
  const roundId = getActiveRoundId();
  const round = await finalizePublishedRound(outcome, roundNumber, roundId);
  startNextActiveRound();

  return round;
};
