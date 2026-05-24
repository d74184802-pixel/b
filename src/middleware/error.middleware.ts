import { Request, Response, NextFunction } from "express";
import { env } from "../config/env";

export const notFoundMiddleware = (_req: Request, res: Response) => {
  res.status(404).json({ message: "Route not found" });
};

export const errorHandlerMiddleware = (
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
) => {
  if (err instanceof Error && err.message === "Not allowed by CORS") {
    return res.status(403).json({ message: "CORS policy violation" });
  }

  if (!env.isProduction) {
    console.error(err);
  }

  return res.status(500).json({ message: "Server Error" });
};
