import { Response } from "express";

import {
  getQueue,
  publishResult,
  refreshQueueHeadFromPattern,
  updateOutcome,
} from "../services/resultQueue.service";
import { savePublishedRound } from "../services/gameRound.service";
import {
  emitAdminQueueUpdated,
  emitPatternChanged,
  emitResultGenerated,
} from "../socket/socket";
import { logAudit } from "../services/audit.service";
import type { AuthRequest } from "../middleware/auth.middleware";
import {
  buildRiskAnalysis,
  ensureSystemWallet,
  evaluateAdminOutcomeOverride,
  formatOutcomeRisk,
  formatRiskAnalysisResponse,
} from "../services/riskAnalysis.service";
import {
  getPatternAdminSnapshot,
  loadPatternState,
} from "../services/patternEngine.service";
import { getPatternAnalytics } from "../services/patternAnalytics.service";
import {
  normalizeColor,
  outcomeFromColor,
  withOutcomeColors,
} from "../utils/resultEngine";

export const getSystemWallet = async (_req: AuthRequest, res: Response) => {
  try {
    const wallet = await ensureSystemWallet();

    return res.json({
      id: wallet.id,
      balance: wallet.balance,
      updatedAt: wallet.updatedAt,
    });
  } catch {
    return res.status(500).json({ message: "Server Error" });
  }
};

export const getRiskAnalysis = async (_req: AuthRequest, res: Response) => {
  try {
    const analysis = await buildRiskAnalysis();

    return res.json(formatRiskAnalysisResponse(analysis));
  } catch {
    return res.status(500).json({ message: "Server Error" });
  }
};

export const getPatternStatus = async (_req: AuthRequest, res: Response) => {
  try {
    const snapshot = await getPatternAdminSnapshot();

    return res.json(snapshot);
  } catch {
    return res.status(500).json({ message: "Server Error" });
  }
};

export const getPatternAnalyticsAdmin = async (
  _req: AuthRequest,
  res: Response
) => {
  try {
    const analytics = await getPatternAnalytics();
    return res.json(analytics);
  } catch {
    return res.status(500).json({ message: "Server Error" });
  }
};

export const getUpcomingResults = async (_req: AuthRequest, res: Response) => {
  try {
    const queue = getQueue();
    const analysis = await buildRiskAnalysis();
    const pattern = await getPatternAdminSnapshot();

    res.json({
      current: withOutcomeColors(queue[0]),
      nextFive: queue.slice(1, 6).map(withOutcomeColors),
      pattern,
      risk: formatRiskAnalysisResponse(analysis),
      protectionMode: analysis.protectionMode,
    });
  } catch {
    res.status(500).json({
      message: "Server Error",
    });
  }
};

export const editUpcomingResult = async (req: AuthRequest, res: Response) => {
  try {
    const { index, number, color } = req.body;

    if (typeof color !== "string" || !color.trim()) {
      return res.status(400).json({ message: "A single color is required" });
    }

    const normalizedColor = normalizeColor(color);
    const resolvedNumber =
      typeof number === "number"
        ? number
        : outcomeFromColor(normalizedColor).number;

    const candidate = outcomeFromColor(normalizedColor, resolvedNumber);
    const overrideCheck = await evaluateAdminOutcomeOverride(candidate);

    const updated = updateOutcome(index, {
      ...overrideCheck.outcome,
      overridden: true,
      overrideReason: "ADMIN_MANUAL",
    });

    emitAdminQueueUpdated({
      current: withOutcomeColors(updated[0]),
      nextFive: updated.slice(1, 6).map(withOutcomeColors),
    });

    await logAudit({
      req,
      action: "ADMIN_RESULT_QUEUE_EDIT",
      resource: "result-queue",
      metadata: {
        index,
        color: normalizedColor,
        safe: overrideCheck.safe,
        warning: overrideCheck.warning,
      },
    });

    res.json({
      message: "Outcome updated",
      queue: updated.map(withOutcomeColors),
      risk: formatOutcomeRisk(overrideCheck.analysis),
      safe: overrideCheck.safe,
      warning: overrideCheck.warning,
    });
  } catch {
    res.status(500).json({
      message: "Server Error",
    });
  }
};

export const publishUpcomingResult = async (req: AuthRequest, res: Response) => {
  try {
    const patternRefresh = await refreshQueueHeadFromPattern();

    if (patternRefresh.protectionMode) {
      const analysis = await buildRiskAnalysis();

      return res.status(409).json({
        message: "Protection mode: no safe outcome available",
        protectionMode: true,
        risk: formatRiskAnalysisResponse(analysis),
      });
    }

    const currentResult = getQueue()[0];
    const overrideCheck = await evaluateAdminOutcomeOverride(currentResult);

    if (!overrideCheck.safe) {
      return res.status(409).json({
        message: "Cannot publish unsafe outcome",
        protectionMode: true,
        warning: overrideCheck.warning,
        risk: overrideCheck.analysis,
      });
    }

    await savePublishedRound(currentResult);

    emitResultGenerated({
      result: currentResult.color,
      overridden: currentResult.overridden ?? false,
      overrideReason: currentResult.overrideReason,
    });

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

    await logAudit({
      req,
      action: "ADMIN_RESULT_PUBLISH",
      resource: "result-queue",
      metadata: { result: currentResult },
    });

    res.json({
      message: "Result published",
      result: currentResult,
      systemWalletBalance: await ensureSystemWallet().then((wallet) => wallet.balance),
    });
  } catch {
    res.status(500).json({
      message: "Server Error",
    });
  }
};

export const applyRiskToQueue = async (_req: AuthRequest, res: Response) => {
  try {
    const patternRefresh = await refreshQueueHeadFromPattern();
    const queue = getQueue();

    if (patternRefresh.protectionMode) {
      const analysis = await buildRiskAnalysis();

      return res.status(409).json({
        message: "Protection mode: no safe outcome available",
        protectionMode: true,
        risk: formatRiskAnalysisResponse(analysis),
      });
    }

    return res.json({
      message: "Pattern-based outcome applied to queue",
      current: queue[0],
      outcome: patternRefresh.outcome,
    });
  } catch {
    return res.status(500).json({ message: "Server Error" });
  }
};
