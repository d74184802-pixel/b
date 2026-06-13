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
import { isFollowQueueResultEnabled } from "./followQueueResult.service";
import { buildRiskAnalysis, fetchCurrentRoundBets } from "./riskAnalysis.service";
import { outcomeFromColor, RoundOutcome } from "../utils/resultEngine";

export type Outcome = GeneratedRoundResult;

let outcomeQueue: GeneratedRoundResult[] = [];

function outcomesMatch(a: GeneratedRoundResult, b: GeneratedRoundResult): boolean {
  return a.number === b.number && a.color === b.color;
}

async function rebuildQueueSlot(index: number): Promise<void> {
  const state = await loadPatternState();
  const patternIndex = state.index + index;
  outcomeQueue[index] = await buildPreviewOutcome(state.family, patternIndex);
}

async function dedupeAdjacentQueueSlot(index: number): Promise<void> {
  if (index <= 0 || index >= outcomeQueue.length) {
    return;
  }

  const previous = outcomeQueue[index - 1];
  const current = outcomeQueue[index];
  if (!previous || !current || !outcomesMatch(previous, current)) {
    return;
  }

  await rebuildQueueSlot(index);

  if (index + 1 < outcomeQueue.length && outcomesMatch(outcomeQueue[index], outcomeQueue[index + 1]!)) {
    await dedupeAdjacentQueueSlot(index + 1);
  }
}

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
    if (offset === 0 && isFollowQueueResultEnabled()) {
      previews.push(await buildPreviewOutcome(state.family, state.index));
    } else if (offset === 0) {
      previews.push(await generateRoundResult());
    } else {
      previews.push(await buildPreviewOutcome(state.family, state.index + offset));
    }
  }

  for (let index = 1; index < previews.length; index += 1) {
    if (outcomesMatch(previews[index - 1]!, previews[index]!)) {
      previews[index] = await buildPreviewOutcome(state.family, state.index + index);
    }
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
  const head = outcomeQueue[0];
  if (head?.overridden && head.overrideReason === "ADMIN_MANUAL") {
    const analysis = await buildRiskAnalysis();
    return {
      applied: false,
      protectionMode: analysis.protectionMode,
      outcome: head,
    };
  }

  if (isFollowQueueResultEnabled()) {
    const analysis = await buildRiskAnalysis();
    if (head) {
      return {
        applied: false,
        protectionMode: analysis.protectionMode,
        outcome: head,
      };
    }

    const state = await loadPatternState();
    const outcome = await buildPreviewOutcome(state.family, state.index);
    outcomeQueue.push(outcome);
    return {
      applied: true,
      protectionMode: analysis.protectionMode,
      outcome,
    };
  }

  const outcome = await generateRoundResult();

  if (outcomeQueue.length === 0) {
    outcomeQueue.push(outcome);
  } else {
    outcomeQueue[0] = outcome;
  }

  const analysis = await buildRiskAnalysis();

  if (outcomeQueue.length > 1 && outcomesMatch(outcomeQueue[0]!, outcomeQueue[1]!)) {
    await dedupeAdjacentQueueSlot(1);
  }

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

  for (let index = 1; index < outcomeQueue.length; index += 1) {
    if (outcomesMatch(outcomeQueue[index - 1]!, outcomeQueue[index]!)) {
      await dedupeAdjacentQueueSlot(index);
    }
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
