import { Response } from "express";

import {
  getQueue,
  publishResult,
  refreshQueueHeadFromRisk,
  updateOutcome,
} from "../services/resultQueue.service";
import { savePublishedRound } from "../services/gameRound.service";
import { emitAdminQueueUpdated } from "../socket/socket";
import { logAudit } from "../services/audit.service";
import type { AuthRequest } from "../middleware/auth.middleware";
import {
  buildRiskAnalysis,
  ensureSystemWallet,
  evaluateAdminOutcomeOverride,
  formatRiskAnalysisResponse,
} from "../services/riskAnalysis.service";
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

export const getUpcomingResults = async (
  req: AuthRequest,
  res: Response
) => {
  try {
    const queue = getQueue();
    const analysis = await buildRiskAnalysis();

    res.json({
      current: queue[0],
      nextFive: queue.slice(1, 6),
      risk: formatRiskAnalysisResponse(analysis),
      protectionMode: analysis.protectionMode,
    });
  } catch (error) {
    res.status(500).json({
      message: "Server Error",
    });
  }
};

export const editUpcomingResult = async (
  req: AuthRequest,
  res: Response
) => {
  try {
    const { index, number, colors, color } = req.body;

    let resolvedColors: string[] | undefined = Array.isArray(colors)
      ? colors
      : undefined;

    if (!resolvedColors && typeof color === "string" && color.trim()) {
      const normalized = color.trim().toUpperCase();
      if (number === 0) {
        resolvedColors =
          normalized === "VIOLET" ? ["RED", "VIOLET"] : [normalized, "VIOLET"];
      } else if (number === 5) {
        resolvedColors =
          normalized === "VIOLET" ? ["GREEN", "VIOLET"] : [normalized, "VIOLET"];
      } else {
        resolvedColors = [normalized];
      }
    }

    const overrideCheck = await evaluateAdminOutcomeOverride(number, resolvedColors);

    const updated = updateOutcome(
      index,
      overrideCheck.outcome.number,
      overrideCheck.outcome.colors
    );

    emitAdminQueueUpdated({
      current: updated[0],
      nextFive: updated.slice(1, 6),
    });

    await logAudit({
      req,
      action: "ADMIN_RESULT_QUEUE_EDIT",
      resource: "result-queue",
      metadata: {
        index,
        number,
        safe: overrideCheck.safe,
        warning: overrideCheck.warning,
      },
    });

    res.json({
      message: "Outcome updated",
      queue: updated,
      risk: overrideCheck.analysis,
      safe: overrideCheck.safe,
      warning: overrideCheck.warning,
    });
  } catch (error) {
    res.status(500).json({
      message: "Server Error",
    });
  }
};

export const publishUpcomingResult = async (
  req: AuthRequest,
  res: Response
) => {
  try {
    const riskRefresh = await refreshQueueHeadFromRisk();

    if (riskRefresh.protectionMode) {
      const analysis = await buildRiskAnalysis();

      return res.status(409).json({
        message: "Protection mode: no safe outcome available",
        protectionMode: true,
        risk: formatRiskAnalysisResponse(analysis),
      });
    }

    const currentResult = getQueue()[0];
    const overrideCheck = await evaluateAdminOutcomeOverride(
      currentResult.number,
      currentResult.colors
    );

    if (!overrideCheck.safe) {
      return res.status(409).json({
        message: "Cannot publish unsafe outcome",
        protectionMode: true,
        warning: overrideCheck.warning,
        risk: overrideCheck.analysis,
      });
    }

    await savePublishedRound(currentResult);

    const updatedQueue = await publishResult();

    emitAdminQueueUpdated({
      current: updatedQueue[0],
      nextFive: updatedQueue.slice(1, 6),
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
  } catch (error) {
    res.status(500).json({
      message: "Server Error",
    });
  }
};

export const applyRiskToQueue = async (_req: AuthRequest, res: Response) => {
  try {
    const riskRefresh = await refreshQueueHeadFromRisk();
    const queue = getQueue();

    if (riskRefresh.protectionMode) {
      const analysis = await buildRiskAnalysis();

      return res.status(409).json({
        message: "Protection mode: no safe outcome available",
        protectionMode: true,
        risk: formatRiskAnalysisResponse(analysis),
      });
    }

    return res.json({
      message: "Risk-based outcome applied to queue",
      current: queue[0],
      risk: riskRefresh.outcome,
    });
  } catch {
    return res.status(500).json({ message: "Server Error" });
  }
};
