import { getColorFromNumber } from "../utils/resultEngine";
import {
  buildRiskAnalysis,
  recommendedOutcomeToQueue,
} from "./riskAnalysis.service";

export interface Outcome {
  number: number;
  colors: string[];
}

let outcomeQueue: Outcome[] = [];

export { getColorFromNumber };

export const generateRiskBasedOutcome = async (): Promise<Outcome | null> => {
  const analysis = await buildRiskAnalysis();

  if (analysis.protectionMode || !analysis.recommendedOutcome) {
    return null;
  }

  return recommendedOutcomeToQueue(analysis);
};

export const generateOutcome = (): Outcome => {
  const number = Math.floor(Math.random() * 10);

  return {
    number,
    colors: getColorFromNumber(number),
  };
};

const placeholderOutcomeFromAnalysis = (
  analysis: Awaited<ReturnType<typeof buildRiskAnalysis>>
): Outcome => {
  const fallback = [...analysis.outcomes].sort(
    (left, right) => right.remainingBalance - left.remainingBalance
  )[0];

  return {
    number: fallback.number,
    colors: fallback.colors,
  };
};

export const initializeQueue = async () => {
  outcomeQueue = [];

  while (outcomeQueue.length < 6) {
    const analysis = await buildRiskAnalysis();
    const outcome =
      (analysis.protectionMode
        ? null
        : recommendedOutcomeToQueue(analysis)) ??
      (analysis.protectionMode
        ? placeholderOutcomeFromAnalysis(analysis)
        : null);

    if (outcome) {
      outcomeQueue.push(outcome);
    }
  }
};

export const refreshQueueHeadFromRisk = async (): Promise<{
  applied: boolean;
  protectionMode: boolean;
  outcome: Outcome | null;
}> => {
  const analysis = await buildRiskAnalysis();

  if (analysis.protectionMode || !analysis.recommendedOutcome) {
    return {
      applied: false,
      protectionMode: true,
      outcome: null,
    };
  }

  const outcome = recommendedOutcomeToQueue(analysis);

  if (!outcome) {
    return {
      applied: false,
      protectionMode: true,
      outcome: null,
    };
  }

  if (outcomeQueue.length === 0) {
    outcomeQueue.push(outcome);
  } else {
    outcomeQueue[0] = outcome;
  }

  return {
    applied: true,
    protectionMode: false,
    outcome,
  };
};

export const setQueueHeadOutcome = (outcome: Outcome) => {
  if (outcomeQueue.length === 0) {
    outcomeQueue.push(outcome);
    return outcomeQueue;
  }

  outcomeQueue[0] = outcome;
  return outcomeQueue;
};

export const getQueue = () => {
  return outcomeQueue;
};

export const publishResult = async () => {
  outcomeQueue.shift();

  const analysis = await buildRiskAnalysis();
  const nextOutcome =
    recommendedOutcomeToQueue(analysis) ??
    (analysis.protectionMode
      ? placeholderOutcomeFromAnalysis(analysis)
      : null);

  if (nextOutcome) {
    outcomeQueue.push(nextOutcome);
  }

  return outcomeQueue;
};

export const updateOutcome = (
  index: number,
  number: number,
  colors?: string[],
) => {
  const normalized =
    colors?.map((color) => color.toUpperCase()).filter(Boolean) ??
    getColorFromNumber(number);

  outcomeQueue[index] = {
    number,
    colors: normalized.length > 0 ? normalized : getColorFromNumber(number),
  };

  return outcomeQueue;
};