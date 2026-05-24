import { Request, Response, NextFunction } from "express";
import { env } from "../config/env";

export const httpsEnforcementMiddleware = (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  if (!env.isProduction || !env.forceHttps) {
    next();
    return;
  }

  const proto = req.headers["x-forwarded-proto"];

  if (proto === "https") {
    next();
    return;
  }

  return res.status(403).json({ message: "HTTPS required" });
};
