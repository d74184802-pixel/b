import { Response, NextFunction } from "express";
import type { AuthRequest } from "./auth.middleware";
import { logAudit } from "../services/audit.service";

const ADMIN_ACTION_MAP: Record<string, string> = {
  "PUT /timed-results": "ADMIN_TIMED_RESULT_EDIT",
  "PUT /aviator/forced-crash": "ADMIN_AVIATOR_EDIT",
  "DELETE /aviator/forced-crash": "ADMIN_AVIATOR_CLEAR",
  "PUT /transfer-rules": "ADMIN_TRANSFER_RULES_UPDATE",
  "GET /upcoming-results": "ADMIN_UPCOMING_RESULTS_VIEW",
  "PUT /edit-result": "ADMIN_RESULT_QUEUE_EDIT",
  "POST /publish-result": "ADMIN_RESULT_PUBLISH",
};

export const adminAuditMiddleware = (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  const routeKey = `${req.method} ${req.path.replace(/\/[a-f0-9-]{20,}/gi, "/:id")}`;
  const action = ADMIN_ACTION_MAP[routeKey];

  if (!action) {
    next();
    return;
  }

  res.on("finish", () => {
    if (res.statusCode < 400) {
      void logAudit({
        req,
        userId: req.user?.userId,
        role: req.user?.role,
        action,
        resource: req.path,
        metadata: {
          method: req.method,
          statusCode: res.statusCode,
          body: req.method !== "GET" ? req.body : undefined,
        },
      });
    }
  });

  next();
};

export const withdrawAgentAuditMiddleware = (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  const actionByPath: Record<string, string> = {
    approve: "WITHDRAWAL_APPROVED",
    reject: "WITHDRAWAL_REJECTED",
  };

  const segment = req.path.split("/").pop() ?? "";

  res.on("finish", () => {
    if (res.statusCode < 400 && actionByPath[segment]) {
      void logAudit({
        req,
        userId: req.user?.userId,
        role: req.user?.role,
        action: actionByPath[segment],
        resource: typeof req.params.id === "string" ? req.params.id : undefined,
        metadata: { reason: req.body?.reason },
      });
    }
  });

  next();
};
