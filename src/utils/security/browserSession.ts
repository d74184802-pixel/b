import type { Request, Response } from "express";
import { extractBearerToken } from "./jwt";

const options = { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict" as const, path: "/" };

export function deliverToken(req: Request, res: Response, token: string) {
  if (req.get("X-Session-Mode") !== "cookie") return token;
  res.set("Cache-Control", "no-store").cookie("fw_session", token, options);
  return "cookie-session";
}

export function clearBrowserSession(res: Response) {
  res.clearCookie("fw_session", options);
}

export function requestToken(req: Request) {
  const bearer = extractBearerToken(req.headers.authorization);
  if (bearer) return bearer;
  if (!["GET","HEAD","OPTIONS"].includes(req.method) && req.get("X-Session-Mode") !== "cookie") return null;
  return req.headers.cookie?.match(/(?:^|;\s*)fw_session=([\w.-]+)(?:;|$)/)?.[1] ?? null;
}
