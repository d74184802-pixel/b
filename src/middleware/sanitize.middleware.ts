import { Request, Response, NextFunction } from "express";
import { sanitizePayload, sanitizeString } from "../utils/security/sanitize";

const sanitizeRecordInPlace = (record: Record<string, unknown>) => {
  for (const key of Object.keys(record)) {
    const value = record[key];

    if (typeof value === "string") {
      record[key] = sanitizeString(value);
      continue;
    }

    if (Array.isArray(value)) {
      record[key] = value.map((item) =>
        typeof item === "string" ? sanitizeString(item) : item
      );
    }
  }
};

export const sanitizeInputMiddleware = (
  req: Request,
  _res: Response,
  next: NextFunction
) => {
  if (req.body && typeof req.body === "object") {
    req.body = sanitizePayload(req.body);
  }

  if (req.query && typeof req.query === "object") {
    sanitizeRecordInPlace(req.query as Record<string, unknown>);
  }

  if (req.params && typeof req.params === "object") {
    sanitizeRecordInPlace(req.params as Record<string, unknown>);
  }

  next();
};
