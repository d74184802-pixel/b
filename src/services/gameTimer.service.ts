import {
  getQueue,
  publishResult,
  refreshQueueHeadFromRisk,
} from "./resultQueue.service";

import {
  emitAdminQueueUpdated,
  emitProtectionModeAlert,
  emitPublishedResult,
  emitRoundUpdate,
  emitTimerUpdate,
} from "../socket/socket";
import {
  buildRiskAnalysis,
  formatRiskAnalysisResponse,
} from "./riskAnalysis.service";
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
          const riskRefresh = await refreshQueueHeadFromRisk();

          if (riskRefresh.protectionMode) {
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
          await savePublishedRound(currentResult);

          const updatedQueue = await publishResult();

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
