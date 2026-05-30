import { randomBytes } from "crypto";
import bcrypt from "bcrypt";

/** Stable placeholder email for OTP-only accounts (User.email is required in schema). */
export function buildOtpOnlyEmail(phone: string): string {
  return `${phone}@otp.bigwin`;
}

export async function hashOtpOnlyPassword(): Promise<string> {
  return bcrypt.hash(randomBytes(32).toString("hex"), 10);
}
