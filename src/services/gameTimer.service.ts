import {
  getQueue,
  publishResult,
  refreshQueueHeadFromPattern,
  setQueueHeadOutcome,
} from "./resultQueue.service";
import { generateRoundResult } from "./patternEngine.service";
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
  getActiveRoundId,
  LOCK_BEFORE_END_SECONDS,
  setCurrentTimer,
  startNextActiveRound,
} from "./activeRound.service";
import { onNewBettingRound, stopBotBetting } from "./botBets.service";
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

    if (timer === LOCK_BEFORE_END_SECONDS || timer === 1) {
      scheduleLockRefresh();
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

        const refresh = await refreshQueueHeadFromPattern();
        let currentResult = refresh.outcome ?? getQueue()[0];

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
