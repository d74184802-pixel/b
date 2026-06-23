import { Response } from "express";

import type { AuthRequest } from "../middleware/auth.middleware";
import { logAudit } from "../services/audit.service";
import { getActiveRound } from "../services/aviator/aviatorRound.service";
import {
  clearForcedAviatorCrashPoint,
  getForcedAviatorCrashPoint,
  setForcedAviatorCrashPoint,
} from "../services/aviator/aviatorMaintenance.service";

export const getAviatorForcedCrashAdmin = async (
  _req: AuthRequest,
  res: Response
) => {
  try {
    const [forcedCrash, round] = await Promise.all([
      getForcedAviatorCrashPoint(),
      getActiveRound(),
    ]);

    return res.json({
      forcedCrash,
      roundPhase: round?.phase ?? null,
      roundId: round?.id ?? null,
    });
  } catch {
    return res.status(500).json({ message: "Server Error" });
  }
};

export const setAviatorForcedCrashAdmin = async (
  req: AuthRequest,
  res: Response
) => {
  try {
    const crashPoint = Number(req.body?.crashPoint);
    const round = await getActiveRound();

    if (round?.phase !== "betting") {
      return res.status(400).json({
        message: "Forced crash can only be set while the round is in betting phase",
      });
    }

    const forcedCrash = await setForcedAviatorCrashPoint(crashPoint);

    await logAudit({
      req,
      action: "ADMIN_AVIATOR_FORCED_CRASH",
      resource: "aviator",
      metadata: { crashPoint: forcedCrash, roundId: round.id },
    });

    return res.json({
      message: `Next Aviator round will crash at ${forcedCrash}x`,
      forcedCrash,
      roundPhase: round.phase,
      roundId: round.id,
    });
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === "crashPoint must be between 1 and 100"
    ) {
      return res.status(400).json({ message: error.message });
    }

    return res.status(500).json({ message: "Server Error" });
  }
};

export const clearAviatorForcedCrashAdmin = async (
  req: AuthRequest,
  res: Response
) => {
  try {
    await clearForcedAviatorCrashPoint();

    await logAudit({
      req,
      action: "ADMIN_AVIATOR_FORCED_CRASH_CLEAR",
      resource: "aviator",
    });

    return res.json({
      message: "Forced Aviator crash cleared",
      forcedCrash: null,
    });
  } catch {
    return res.status(500).json({ message: "Server Error" });
  }
};
