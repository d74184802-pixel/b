import { Role } from "@prisma/client";
import { prisma } from "../config/prisma";
import { signAccessToken, type JwtPayload } from "../utils/security/jwt";

export const SESSION_REVOKED_CODE = "SESSION_REVOKED";

export async function bumpTokenVersion(userId: string): Promise<number> {
  const updated = await prisma.user.update({
    where: { id: userId },
    data: { tokenVersion: { increment: 1 } },
    select: { tokenVersion: true },
  });

  return updated.tokenVersion;
}

/** Invalidates all JWTs for this user (logout or superseded by a new login). */
export async function revokeUserSession(userId: string): Promise<void> {
  await bumpTokenVersion(userId);
}

export async function issueUserAccessToken(input: {
  userId: string;
  role: Role;
  adminVerified?: boolean;
}): Promise<string> {
  const account = await prisma.user.findUniqueOrThrow({ where: { id: input.userId }, select: { accountStatus: true } });
  if (account.accountStatus !== "ACTIVE") throw new Error("Account restricted");
  const tokenVersion = await bumpTokenVersion(input.userId);

  return signAccessToken({
    userId: input.userId,
    role: input.role,
    tokenVersion,
    adminVerified: input.adminVerified,
  });
}

/** Admin 2FA: new JWT with same session version (does not kick other devices mid-flow). */
export async function reissueAdminVerifiedToken(input: {
  superVerified?: boolean;
  userId: string;
  role: Role;
}): Promise<string | null> {
  const user = await prisma.user.findUnique({
    where: { id: input.userId },
    select: { tokenVersion: true },
  });

  if (!user) {
    return null;
  }

  return signAccessToken({
    userId: input.userId,
    role: input.role,
    tokenVersion: user.tokenVersion,
    adminVerified: true,
    superVerified: input.superVerified === true,
  });
}

export type ActiveSessionUser = {
  userId: string;
  role: Role;
  adminVerified: boolean;
};

export async function validateActiveSession(
  decoded: JwtPayload
): Promise<
  | { ok: true; user: ActiveSessionUser }
  | { ok: false; reason: "invalid_token" | "revoked" }
> {
  if (
    typeof decoded.tokenVersion !== "number" ||
    !Number.isInteger(decoded.tokenVersion) ||
    decoded.tokenVersion < 0
  ) {
    return { ok: false, reason: "invalid_token" };
  }

  const row = await prisma.user.findUnique({
    where: { id: decoded.userId },
    select: { id: true, role: true, tokenVersion: true, accountStatus: true },
  });

  if (!row || row.role !== decoded.role || row.accountStatus !== "ACTIVE") {
    return { ok: false, reason: "invalid_token" };
  }

  if (row.tokenVersion !== decoded.tokenVersion) {
    return { ok: false, reason: "revoked" };
  }

  return {
    ok: true,
    user: {
      userId: row.id,
      role: row.role,
      adminVerified: decoded.adminVerified === true,
    },
  };
}

export function sessionRevokedResponse() {
  return {
    message: "Signed in on another device. Please sign in again.",
    code: SESSION_REVOKED_CODE,
  };
}
