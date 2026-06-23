import { Response } from "express";

import {
  getQueue,
  publishResult,
  refreshQueueHeadFromPattern,
  updateOutcome,
} from "../services/resultQueue.service";
import { savePublishedRound } from "../services/gameRound.service";
import {
  emitAdminQueueSnapshot,
  emitAdminQueueUpdated,
  emitFollowQueueResultChanged,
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
  listSystemWallets,
} from "../services/riskAnalysis.service";
import {
  getPatternAdminSnapshot,
  loadPatternState,
} from "../services/patternEngine.service";
import { getPatternAnalytics } from "../services/patternAnalytics.service";
import {
  isFollowQueueResultEnabled,
  setFollowQueueResultEnabled,
} from "../services/followQueueResult.service";
import {
  normalizeColor,
  outcomeFromColor,
  withOutcomeColors,
} from "../utils/resultEngine";

export const getSystemWallet = async (_req: AuthRequest, res: Response) => {
  try {
    const wallets = await listSystemWallets();
    const colorWallet = wallets.find((wallet) => wallet.game === "color");

    return res.json({
      wallets: wallets.map((wallet) => ({
        game: wallet.game,
        label: wallet.label,
        id: wallet.id,
        balance: wallet.balance,
        updatedAt: wallet.updatedAt,
      })),
      id: colorWallet?.id ?? wallets[0]?.id,
      balance: colorWallet?.balance ?? wallets[0]?.balance ?? 0,
      updatedAt: colorWallet?.updatedAt ?? wallets[0]?.updatedAt,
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
      followQueueResult: isFollowQueueResultEnabled(),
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
    let currentResult = getQueue()[0];

    if (!isFollowQueueResultEnabled()) {
      const patternRefresh = await refreshQueueHeadFromPattern();
      currentResult = patternRefresh.outcome ?? getQueue()[0];

      if (patternRefresh.protectionMode) {
        console.warn(
          "Admin publish: no fully safe outcome — using least-damage result."
        );
      }
    }

    if (!currentResult) {
      return res.status(500).json({ message: "No result available to publish" });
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
    if (isFollowQueueResultEnabled()) {
      return res.status(409).json({
        message: "Follow Queue is enabled — disable it to apply house protection to slot 1.",
      });
    }

    const patternRefresh = await refreshQueueHeadFromPattern();
    const queue = getQueue();

    emitAdminQueueSnapshot();

    return res.json({
      message: patternRefresh.protectionMode
        ? "Least-damage outcome applied (no fully safe result)"
        : "Pattern-based outcome applied to queue",
      current: queue[0],
      outcome: patternRefresh.outcome,
      protectionMode: patternRefresh.protectionMode,
    });
  } catch {
    return res.status(500).json({ message: "Server Error" });
  }
};

export const setFollowQueueResult = async (req: AuthRequest, res: Response) => {
  try {
    const { enabled } = req.body;

    if (typeof enabled !== "boolean") {
      return res.status(400).json({ message: "enabled must be a boolean" });
    }

    await setFollowQueueResultEnabled(enabled);
    emitFollowQueueResultChanged(enabled);

    if (!enabled) {
      await refreshQueueHeadFromPattern();
      emitAdminQueueSnapshot();
    }

    await logAudit({
      req,
      action: "ADMIN_FOLLOW_QUEUE_TOGGLE",
      resource: "result-queue",
      metadata: { enabled },
    });

    return res.json({
      message: enabled
        ? "Follow Queue enabled — slot 1 will publish exactly as shown."
        : "Follow Queue disabled — house protection may adjust slot 1 again.",
      followQueueResult: enabled,
    });
  } catch {
    return res.status(500).json({ message: "Server Error" });
  }
};
