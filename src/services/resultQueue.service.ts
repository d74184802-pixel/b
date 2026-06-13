import {
  advancePatternState,
  generateRoundResult,
  GeneratedRoundResult,
  initializePatternEngine,
  loadPatternState,
  peekPatternColors,
  readPatternColorAt,
} from "./patternEngine.service";
import { bestNumberForColor } from "./colorBalance.service";
import { buildRiskAnalysis, fetchCurrentRoundBets } from "./riskAnalysis.service";
import { outcomeFromColor, RoundOutcome } from "../utils/resultEngine";

export type Outcome = GeneratedRoundResult;

let outcomeQueue: GeneratedRoundResult[] = [];

const buildPreviewOutcome = async (
  family: number,
  index: number
): Promise<GeneratedRoundResult> => {
  const patternColor = readPatternColorAt(family, index);
  const bets = await fetchCurrentRoundBets();
  const number = bestNumberForColor(patternColor, bets);

  return {
    ...outcomeFromColor(patternColor, number),
    patternFamily: family,
    patternPosition: index,
    patternColor,
    overridden: false,
    overrideReason: null,
  };
};

const buildPreviewQueueFromState = async (count: number) => {
  const state = await loadPatternState();
  const colors = peekPatternColors(state, count);
  const previews: GeneratedRoundResult[] = [];

  for (let offset = 0; offset < colors.length; offset += 1) {
    previews.push(await buildPreviewOutcome(state.family, state.index + offset));
  }

  return previews;
};

export const initializeQueue = async () => {
  await initializePatternEngine();
  outcomeQueue = await buildPreviewQueueFromState(6);
};

export const refreshQueueHeadFromPattern = async (): Promise<{
  applied: boolean;
  protectionMode: boolean;
  outcome: GeneratedRoundResult | null;
}> => {
  const outcome = await generateRoundResult();

  if (outcomeQueue.length === 0) {
    outcomeQueue.push(outcome);
  } else {
    outcomeQueue[0] = outcome;
  }

  const analysis = await buildRiskAnalysis();

  return {
    applied: true,
    protectionMode: analysis.protectionMode,
    outcome,
  };
};

export const setQueueHeadOutcome = (outcome: RoundOutcome) => {
  const normalized: GeneratedRoundResult = {
    color: outcome.color,
    number: outcome.number,
    patternFamily: outcome.patternFamily ?? outcomeQueue[0]?.patternFamily ?? 0,
    patternPosition: outcome.patternPosition ?? outcomeQueue[0]?.patternPosition ?? 0,
    patternColor: outcome.patternColor ?? outcome.color,
    overridden: outcome.overridden ?? true,
    overrideReason: outcome.overrideReason ?? "ADMIN_MANUAL",
  };

  if (outcomeQueue.length === 0) {
    outcomeQueue.push(normalized);
    return outcomeQueue;
  }

  outcomeQueue[0] = normalized;
  return outcomeQueue;
};

export const getQueue = () => outcomeQueue;

/** Drop slot 0 immediately when a result goes live (before async pattern/DB work). */
export const shiftQueueHeadSync = (): GeneratedRoundResult[] => {
  if (outcomeQueue.length > 0) {
    outcomeQueue.shift();
  }
  return outcomeQueue;
};

export const publishResult = async (options?: { skipShift?: boolean }) => {
  if (!options?.skipShift) {
    outcomeQueue.shift();
  }

  await advancePatternState(await loadPatternState());

  const previews = await buildPreviewQueueFromState(1);

  if (previews[0]) {
    outcomeQueue.push(previews[0]);
  }

  while (outcomeQueue.length < 6) {
    const state = await loadPatternState();
    const nextIndex = state.index + outcomeQueue.length;
    outcomeQueue.push(await buildPreviewOutcome(state.family, nextIndex));
  }

  return outcomeQueue;
};

export const updateOutcome = (index: number, outcome: RoundOutcome) => {
  outcomeQueue[index] = {
    color: outcome.color,
    number: outcome.number,
    patternFamily: outcome.patternFamily ?? outcomeQueue[index]?.patternFamily ?? 0,
    patternPosition:
      outcome.patternPosition ?? outcomeQueue[index]?.patternPosition ?? 0,
    patternColor: outcome.patternColor ?? outcome.color,
    overridden: true,
    overrideReason: outcome.overrideReason ?? "ADMIN_MANUAL",
  };

  return outcomeQueue;
};

export const peekUpcomingPatternColors = async (count: number) => {
  const state = await loadPatternState();
  return peekPatternColors(state, count);
};
