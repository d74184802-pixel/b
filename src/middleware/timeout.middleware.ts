import { Request, Response, NextFunction } from "express";
import { env } from "../config/env";

export const requestTimeoutMiddleware = (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  req.setTimeout(env.requestTimeoutMs, () => {
    if (!res.headersSent) {
      res.status(408).json({ message: "Request timeout" });
    }
  });

  next();
};
