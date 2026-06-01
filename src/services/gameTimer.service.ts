import {
  getQueue,
  publishResult,
  refreshQueueHeadFromPattern,
} from "./resultQueue.service";
import { withOutcomeColors } from "../utils/resultEngine";
import {
  emitAdminQueueUpdated,
  emitPatternChanged,
  emitProtectionModeAlert,
  emitPublishedResult,
  emitResultGenerated,
  emitRoundUpdate,
  emitTimerUpdate,
} from "../socket/socket";
import {
  buildRiskAnalysis,
  formatRiskAnalysisResponse,
} from "./riskAnalysis.service";
import { loadPatternState } from "./patternEngine.service";
import {
  captureActiveRoundSnapshot,
  LOCK_BEFORE_END_SECONDS,
  setCurrentTimer,
  startNextActiveRound,
} from "./activeRound.service";
import { finalizePublishedRound } from "./gameRound.service";

let timer = 30;
let isPublishing = false;
let pendingLockRefresh: Promise<void> | null = null;

const scheduleLockRefresh = (): void => {
  if (pendingLockRefresh) {
    return;
  }

  pendingLockRefresh = refreshQueueHeadFromPattern()
    .then((refresh) => {
      if (refresh.protectionMode) {
        console.warn("Protection mode detected during lock refresh.");
      }
    })
    .catch((error) => {
      console.error("Lock-phase result refresh failed", error);
    })
    .finally(() => {
      pendingLockRefresh = null;
    });
};

const resetTimerForNextRound = (): void => {
  timer = 30;
  setCurrentTimer(timer);
  emitTimerUpdate(timer);
  emitRoundUpdate();
};

const handleProtectionMode = async (): Promise<void> => {
  console.error("Protection mode: no safe outcome. Round publish skipped.");
  const analysis = await buildRiskAnalysis();
  emitProtectionModeAlert({
    message:
      "House balance cannot cover payouts. Top up system wallet or reduce bets.",
    protectionMode: true,
    risk: formatRiskAnalysisResponse(analysis),
  });
  resetTimerForNextRound();
};

export const startGameTimer = () => {
  setInterval(() => {
    if (isPublishing) {
      return;
    }

    timer--;
    setCurrentTimer(timer);
    emitTimerUpdate(timer);

    if (timer === LOCK_BEFORE_END_SECONDS || timer === 1) {
      scheduleLockRefresh();
    }

    if (timer > 0) {
      return;
    }

    isPublishing = true;

    void (async () => {
      try {
        let currentResult = getQueue()[0];

        if (!currentResult) {
          if (pendingLockRefresh) {
            await pendingLockRefresh;
          }
          currentResult = getQueue()[0];
        }

        if (!currentResult) {
          const patternRefresh = await refreshQueueHeadFromPattern();

          if (patternRefresh.protectionMode) {
            await handleProtectionMode();
            isPublishing = false;
            return;
          }

          currentResult = getQueue()[0];
        }

        if (!currentResult) {
          throw new Error("No result available to publish.");
        }

        const completedRound = captureActiveRoundSnapshot();

        emitPublishedResult(currentResult);
        emitResultGenerated({
          result: currentResult.color,
          overridden: currentResult.overridden ?? false,
          overrideReason: currentResult.overrideReason,
        });

        startNextActiveRound();
        resetTimerForNextRound();
        isPublishing = false;

        await finalizePublishedRound(
          currentResult,
          completedRound.roundNumber,
          completedRound.roundId
        );

        const updatedQueue = await publishResult();
        const patternState = await loadPatternState();

        emitPatternChanged({
          family: patternState.family,
          position: patternState.index,
        });

        emitAdminQueueUpdated({
          current: withOutcomeColors(updatedQueue[0]),
          nextFive: updatedQueue.slice(1, 6).map(withOutcomeColors),
        });
      } catch (error) {
        console.error("Failed to publish game round", error);
        isPublishing = false;
      }
    })();
  }, 1000);
};
