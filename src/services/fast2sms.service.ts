import { randomInt, randomUUID } from "crypto";
import bcrypt from "bcrypt";
import { env } from "../config/env";
import { normalizePhone } from "../utils/otp/normalizePhone";

const OTP_HASH_ROUNDS = 10;
const SMS_SUCCESS_MESSAGE = "SMS sent successfully.";

/** Fast2SMS Dev API authorization (paired with DLT sender WMNSE + template 62). */
const FAST2SMS_AUTHORIZATION_KEY =
  "fauGbYv6WbR123eoV70t5wJXpUldmFuzkQPZsxnBIKi9gOHk8qguTAnRX0skoh4HaJZ3OEiv6FPBQYyu";

type Fast2SmsResponse = {
  return?: boolean;
  request_id?: string;
  message?: string | string[];
  status_code?: number;
};

export class Fast2SmsError extends Error {
  readonly statusCode?: number;

  constructor(message: string, statusCode?: number) {
    super(message);
    this.name = "Fast2SmsError";
    this.statusCode = statusCode;
  }

  get isAuthError(): boolean {
    return (
      this.statusCode === 412 ||
      /invalid authentication/i.test(this.message) ||
      /authorization key/i.test(this.message)
    );
  }

  get isSenderError(): boolean {
    return (
      this.statusCode === 406 ||
      /invalid sender/i.test(this.message)
    );
  }

  get isTemplateError(): boolean {
    return (
      /invalid message/i.test(this.message) ||
      /template/i.test(this.message)
    );
  }

  get isConfigError(): boolean {
    return this.isAuthError || this.isSenderError || this.isTemplateError;
  }
}

export type SendOtpResult = {
  sessionId: string;
  otpHash: string;
};

function extractResponseMessage(data: Fast2SmsResponse): string {
  if (typeof data.message === "string" && data.message.trim()) {
    return data.message.trim();
  }
  if (Array.isArray(data.message) && data.message[0]) {
    return String(data.message[0]).trim();
  }
  return "";
}

function extractErrorMessage(data: Fast2SmsResponse): string {
  const message = extractResponseMessage(data);
  return message || "Failed to send OTP SMS";
}

function isSmsSentSuccessfully(data: Fast2SmsResponse): boolean {
  if (data.return === true) {
    return true;
  }

  return extractResponseMessage(data) === SMS_SUCCESS_MESSAGE;
}

/**
 * Fast2SMS DLT route — registered template with OTP variable.
 * @see https://docs.fast2sms.com/reference/send-sms-dlt.md
 */
export async function sendOtpViaFast2Sms(phone: string): Promise<SendOtpResult> {
  const otp = String(randomInt(100_000, 999_999));
  const numbers = normalizePhone(phone);

  const body = {
    route: "dlt",
    sender_id: env.fast2smsSenderId(),
    message: env.fast2smsDltMessageId(),
    variables_values: `${otp}|`,
    flash: 0,
    numbers,
  };

  if (env.nodeEnv !== "production") {
    console.info(
      `[OTP] Fast2SMS DLT → ${numbers} (sender=${body.sender_id}, template=${body.message})`
    );
  }

  const response = await fetch(env.fast2smsApiUrl(), {
    method: "POST",
    headers: {
      authorization: FAST2SMS_AUTHORIZATION_KEY,
      "content-type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(body),
  });

  let data: Fast2SmsResponse;
  try {
    data = (await response.json()) as Fast2SmsResponse;
  } catch {
    throw new Fast2SmsError("Invalid response from SMS provider");
  }

  if (!response.ok || !isSmsSentSuccessfully(data)) {
    if (env.nodeEnv !== "production") {
      console.warn("[OTP] Fast2SMS DLT response:", JSON.stringify(data));
    }
    throw new Fast2SmsError(extractErrorMessage(data), data.status_code);
  }

  const sessionId = data.request_id ?? randomUUID();
  const otpHash = await bcrypt.hash(otp, OTP_HASH_ROUNDS);

  return { sessionId, otpHash };
}

export async function verifyOtpHash(otpHash: string, otp: string): Promise<boolean> {
  return bcrypt.compare(otp.trim(), otpHash);
}
