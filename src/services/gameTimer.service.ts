import {
  getQueue,
  publishResult,
  refreshQueueHeadFromPattern,
} from "./resultQueue.service";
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
import { setCurrentTimer } from "./activeRound.service";
import { savePublishedRound } from "./gameRound.service";

let timer = 30;
let isPublishing = false;

export const startGameTimer = () => {
  setInterval(() => {
    timer--;
    setCurrentTimer(timer);

    emitTimerUpdate(timer);

    if (timer <= 0 && !isPublishing) {
      isPublishing = true;

      void (async () => {
        try {
          const patternRefresh = await refreshQueueHeadFromPattern();

          if (patternRefresh.protectionMode) {
            console.error(
              "Protection mode: no safe outcome. Round publish skipped."
            );
            const analysis = await buildRiskAnalysis();
            emitProtectionModeAlert({
              message: "No safe outcome available. Round publish skipped.",
              protectionMode: true,
              risk: formatRiskAnalysisResponse(analysis),
            });
            emitRoundUpdate();
            timer = 30;
            return;
          }

          const currentResult = getQueue()[0];
          emitPublishedResult(currentResult);
          emitResultGenerated({
            result: currentResult.color,
            overridden: currentResult.overridden ?? false,
            overrideReason: currentResult.overrideReason,
          });
          await savePublishedRound(currentResult);

          const updatedQueue = await publishResult();
          const patternState = await loadPatternState();

          emitPatternChanged({
            family: patternState.family,
            position: patternState.index,
          });

          emitAdminQueueUpdated({
            current: updatedQueue[0],
            nextFive: updatedQueue.slice(1, 6),
          });

          emitRoundUpdate();
          timer = 30;
        } catch (error) {
          console.error("Failed to save game round", error);
        } finally {
          isPublishing = false;
        }
      })();
    }
  }, 1000);
};
