import { createHash, timingSafeEqual } from "node:crypto";

import { prisma } from "../config/prisma";

export async function assignedSuperAdmin(id: string) {
  const publicId = Number(process.env.SUPER_ADMIN_PUBLIC_ID ?? "100002");
  if (!Number.isSafeInteger(publicId) || publicId <= 0) return false;
  return !!(await prisma.user.findFirst({where:{id, publicId, role:"ADMIN", accountStatus:"ACTIVE"},select:{id:true}}));
}

export function verifySuperPasscode(value: string) {
  const expected = process.env.SUPER_ADMIN_PASSCODE;
  if (!expected) return false;
  const digest = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(digest(value), digest(expected));
}
