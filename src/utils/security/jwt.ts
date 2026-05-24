import jwt, { type SignOptions } from "jsonwebtoken";
import { Role } from "@prisma/client";
import { env } from "../../config/env";

export type JwtPayload = {
  userId: string;
  role: Role;
  adminVerified?: boolean;
};

export const signAccessToken = (payload: JwtPayload): string => {
  const options: SignOptions = {
    expiresIn: env.jwtExpiresIn as SignOptions["expiresIn"],
    issuer: "color-trading-api",
    audience: "color-trading-client",
  };

  return jwt.sign(payload, env.jwtSecret(), options);
};

export const verifyAccessToken = (token: string): JwtPayload => {
  const decoded = jwt.verify(token, env.jwtSecret(), {
    issuer: "color-trading-api",
    audience: "color-trading-client",
  });

  if (
    typeof decoded !== "object" ||
    decoded === null ||
    !("userId" in decoded) ||
    !("role" in decoded) ||
    typeof decoded.userId !== "string" ||
    typeof decoded.role !== "string"
  ) {
    throw new Error("INVALID_TOKEN_PAYLOAD");
  }

  if (!Object.values(Role).includes(decoded.role as Role)) {
    throw new Error("INVALID_TOKEN_ROLE");
  }

  const adminVerified =
    "adminVerified" in decoded && decoded.adminVerified === true;

  return {
    userId: decoded.userId,
    role: decoded.role as Role,
    adminVerified,
  };
};

export const extractBearerToken = (
  authorizationHeader: string | undefined
): string | null => {
  if (!authorizationHeader?.startsWith("Bearer ")) {
    return null;
  }

  const token = authorizationHeader.slice(7).trim();

  return token.length > 0 ? token : null;
};
