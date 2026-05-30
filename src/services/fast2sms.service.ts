import { randomInt, randomUUID } from "crypto";
import bcrypt from "bcrypt";
import { env } from "../config/env";
import { normalizePhone } from "../utils/otp/normalizePhone";

const FAST2SMS_BULK_URL = "https://www.fast2sms.com/dev/bulkV2";
const OTP_HASH_ROUNDS = 10;

type Fast2SmsResponse = {
  return?: boolean;
  request_id?: string;
  message?: string | string[];
  status_code?: number;
};

export class Fast2SmsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "Fast2SmsError";
  }
}

export type SendOtpResult = {
  sessionId: string;
  otpHash: string;
};

function formatOtpMessage(otp: string): string {
  const template =
    process.env.FAST2SMS_OTP_MESSAGE?.trim() ??
    "Your BigWin OTP is {otp}. Valid for 5 minutes. Do not share with anyone.";
  return template.replace(/\{otp\}/g, otp);
}

function extractErrorMessage(data: Fast2SmsResponse): string {
  if (typeof data.message === "string" && data.message.trim()) {
    return data.message;
  }
  if (Array.isArray(data.message) && data.message[0]) {
    return data.message[0];
  }
  return "Failed to send OTP SMS";
}

/**
 * Fast2SMS Quick SMS — no DLT registration required.
 * @see https://docs.fast2sms.com/reference/quick-sms.md
 */
export async function sendOtpViaFast2Sms(phone: string): Promise<SendOtpResult> {
  const apiKey = env.fast2smsApiKey();
  const otp = String(randomInt(100_000, 999_999));
  const numbers = normalizePhone(phone);
  const message = formatOtpMessage(otp);

  if (env.nodeEnv !== "production") {
    console.info(`[OTP] Fast2SMS Quick SMS (route=q) → ${numbers}`);
  }

  const response = await fetch(FAST2SMS_BULK_URL, {
    method: "POST",
    headers: {
      authorization: apiKey,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      route: "q",
      message,
      numbers,
      flash: "0",
    }),
  });

  let data: Fast2SmsResponse;
  try {
    data = (await response.json()) as Fast2SmsResponse;
  } catch {
    throw new Fast2SmsError("Invalid response from SMS provider");
  }

  if (!response.ok || data.return !== true) {
    throw new Fast2SmsError(extractErrorMessage(data));
  }

  const sessionId = data.request_id ?? randomUUID();
  const otpHash = await bcrypt.hash(otp, OTP_HASH_ROUNDS);

  return { sessionId, otpHash };
}

export async function verifyOtpHash(otpHash: string, otp: string): Promise<boolean> {
  return bcrypt.compare(otp.trim(), otpHash);
}
