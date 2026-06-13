import {
  getQueue,
  publishResult,
  refreshQueueHeadFromPattern,
  setQueueHeadOutcome,
  shiftQueueHeadSync,
} from "./resultQueue.service";
import { generateRoundResult } from "./patternEngine.service";
import {
  emitAdminQueueSnapshot,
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
  getActiveRoundId,
  LOCK_BEFORE_END_SECONDS,
  setCurrentTimer,
  startNextActiveRound,
} from "./activeRound.service";
import { onNewBettingRound, stopBotBetting } from "./botBets.service";
import { finalizePublishedRound } from "./gameRound.service";
import { isFollowQueueResultEnabled } from "./followQueueResult.service";

let timer = 30;
let isPublishing = false;
let pendingLockRefresh: Promise<void> | null = null;

const shouldRefreshQueueHead = (secondsLeft: number): boolean => {
  if (isFollowQueueResultEnabled()) {
    return false;
  }

  if (secondsLeft <= 0) {
    return false;
  }

  if (secondsLeft <= LOCK_BEFORE_END_SECONDS) {
    return true;
  }

  return secondsLeft % 5 === 0;
};

const scheduleQueueHeadRefresh = (): void => {
  if (pendingLockRefresh) {
    return;
  }

  pendingLockRefresh = refreshQueueHeadFromPattern()
    .then((refresh) => {
      emitAdminQueueSnapshot();
      if (refresh.protectionMode) {
        console.warn("Protection mode detected during queue head refresh.");
      }
    })
    .catch((error) => {
      console.error("Queue head refresh failed", error);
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
  onNewBettingRound(getActiveRoundId());
};

export const startGameTimer = () => {
  setInterval(() => {
    if (isPublishing) {
      return;
    }

    timer--;
    setCurrentTimer(timer);
    emitTimerUpdate(timer);

    if (shouldRefreshQueueHead(timer)) {
      scheduleQueueHeadRefresh();
    }

    if (timer === LOCK_BEFORE_END_SECONDS) {
      stopBotBetting();
    }

    if (timer > 0) {
      return;
    }

    stopBotBetting();
    isPublishing = true;

    void (async () => {
      try {
        if (pendingLockRefresh) {
          await pendingLockRefresh;
        }

        let currentResult = getQueue()[0];

        if (!currentResult) {
          const refresh = await refreshQueueHeadFromPattern();
          currentResult = refresh.outcome ?? getQueue()[0];

          if (!currentResult) {
            currentResult = await generateRoundResult();
            setQueueHeadOutcome(currentResult);
          }

          if (refresh.protectionMode) {
            const analysis = await buildRiskAnalysis();
            console.warn(
              "No fully safe color outcome — publishing least-damage result.",
              analysis.recommendedOutcome
            );
            emitProtectionModeAlert({
              message:
                "No fully safe outcome. Published the least-damaging result for the house.",
              protectionMode: true,
              risk: formatRiskAnalysisResponse(analysis),
            });
          }
        } else if (!isFollowQueueResultEnabled()) {
          const analysis = await buildRiskAnalysis();
          if (analysis.protectionMode) {
            console.warn(
              "No fully safe color outcome — publishing least-damage result.",
              analysis.recommendedOutcome
            );
            emitProtectionModeAlert({
              message:
                "No fully safe outcome. Published the least-damaging result for the house.",
              protectionMode: true,
              risk: formatRiskAnalysisResponse(analysis),
            });
          }
        }

        const completedRound = captureActiveRoundSnapshot();

        emitPublishedResult(currentResult);
        emitResultGenerated({
          result: currentResult.color,
          overridden: currentResult.overridden ?? false,
          overrideReason: currentResult.overrideReason,
        });

        shiftQueueHeadSync();
        emitAdminQueueSnapshot();

        startNextActiveRound();
        resetTimerForNextRound();
        if (!isFollowQueueResultEnabled()) {
          scheduleQueueHeadRefresh();
        }
        isPublishing = false;

        void publishResult({ skipShift: true })
          .then(() => {
            emitAdminQueueSnapshot();
          })
          .catch((error) => {
            console.error("Failed to refill result queue", error);
          });

        const patternState = await loadPatternState();
        emitPatternChanged({
          family: patternState.family,
          position: patternState.index,
        });

        void finalizePublishedRound(
          currentResult,
          completedRound.roundNumber,
          completedRound.roundId,
        ).catch((error) => {
          console.error("Failed to finalize published round", error);
        });
      } catch (error) {
        console.error("Failed to publish game round", error);
        isPublishing = false;
      }
    })();
  }, 1000);
};
