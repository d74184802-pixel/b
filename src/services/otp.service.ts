import { OtpType } from "@prisma/client";
import { prisma } from "../config/prisma";
import {
  calculateOtpCooldown,
  getRemainingCooldownSeconds,
} from "../utils/otp/calculateOtpCooldown";
import { normalizePhone } from "../utils/otp/normalizePhone";
import {
  signOtpActionToken,
  type OtpActionTokenPayload,
} from "../utils/otp/otpActionToken";
import {
  sendOtpViaFast2Sms,
  verifyOtpHash,
} from "./fast2sms.service";

const OTP_EXPIRY_MS = 5 * 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;
const VERIFY_LOCK_MS = 15 * 60 * 1000;

/** Action OTPs get a fresh send when the user starts a new withdraw/bank save flow. */
const ACTION_OTP_TYPES = new Set<OtpType>([
  OtpType.WALLET_VERIFICATION,
  OtpType.BANK_VERIFICATION,
]);

export class OtpCooldownError extends Error {
  remainingSeconds: number;

  constructor(remainingSeconds: number) {
    super("OTP_COOLDOWN");
    this.remainingSeconds = remainingSeconds;
  }
}

export class OtpVerificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OtpVerificationError";
  }
}

type RateLimitKey = {
  phone: string;
  otpType: OtpType;
};

const rateLimitIdentifier = (
  value: string,
  otpType: OtpType
): string => `${value}:${otpType}`;

async function getRateLimitRecord(key: RateLimitKey) {
  return prisma.otpRateLimit.findUnique({
    where: {
      identifier_identifierType: {
        identifier: rateLimitIdentifier(key.phone, key.otpType),
        identifierType: "phone",
      },
    },
  });
}

/** Cooldown is per phone number + OTP flow (login vs registration), not per IP. */
async function assertRateLimitAllowed(phone: string, otpType: OtpType): Promise<void> {
  const record = await getRateLimitRecord({ phone, otpType });

  if (!record) {
    return;
  }

  const remaining = getRemainingCooldownSeconds(
    record.otpRequestCount,
    record.lastOtpSentAt,
    record.blockedUntil
  );

  if (remaining > 0) {
    throw new OtpCooldownError(remaining);
  }
}

async function incrementRateLimit(key: RateLimitKey): Promise<void> {
  const now = new Date();
  const existing = await getRateLimitRecord(key);
  const nextCount = (existing?.otpRequestCount ?? 0) + 1;
  const cooldownSeconds = calculateOtpCooldown(nextCount);
  const blockedUntil =
    cooldownSeconds >= 86400
      ? new Date(now.getTime() + cooldownSeconds * 1000)
      : null;

  const scopedIdentifier = rateLimitIdentifier(key.phone, key.otpType);

  await prisma.otpRateLimit.upsert({
    where: {
      identifier_identifierType: {
        identifier: scopedIdentifier,
        identifierType: "phone",
      },
    },
    create: {
      identifier: scopedIdentifier,
      identifierType: "phone",
      otpRequestCount: nextCount,
      lastOtpSentAt: now,
      blockedUntil,
    },
    update: {
      otpRequestCount: nextCount,
      lastOtpSentAt: now,
      blockedUntil,
    },
  });
}

/** Clears send-OTP cooldown for this phone number and flow. */
export async function clearOtpSendCooldown(
  phone: string,
  otpType: OtpType
): Promise<void> {
  await prisma.otpRateLimit.deleteMany({
    where: {
      identifier: rateLimitIdentifier(phone, otpType),
      identifierType: "phone",
    },
  });
}

async function invalidatePreviousSessions(
  phone: string,
  otpType: OtpType
): Promise<void> {
  await prisma.otpVerification.updateMany({
    where: {
      phone,
      otpType,
      verified: false,
      expiresAt: { gt: new Date() },
    },
    data: {
      expiresAt: new Date(),
    },
  });
}

export async function sendOtpSession(input: {
  phone: string;
  otpType: OtpType;
  ip: string;
  metadata?: Record<string, unknown>;
  /** When true, invalidates the active session and sends a new OTP (resend). */
  forceNew?: boolean;
}): Promise<{ message: string }> {
  const phone = normalizePhone(input.phone);

  if (!input.forceNew) {
    const activeSession = await getLatestActiveSession(phone, input.otpType);
    if (activeSession) {
      return { message: "OTP sent successfully" };
    }
  }

  if (ACTION_OTP_TYPES.has(input.otpType)) {
    await clearOtpSendCooldown(phone, input.otpType);
  }

  await assertRateLimitAllowed(phone, input.otpType);

  await invalidatePreviousSessions(phone, input.otpType);

  const { sessionId, otpHash } = await sendOtpViaFast2Sms(phone);
  const expiresAt = new Date(Date.now() + OTP_EXPIRY_MS);

  const metadataPayload = {
    ...(input.metadata ?? {}),
    otpHash,
  };

  await prisma.otpVerification.create({
    data: {
      phone,
      sessionId,
      otpType: input.otpType,
      expiresAt,
      metadata: JSON.stringify(metadataPayload),
    },
  });

  await incrementRateLimit({ phone, otpType: input.otpType });

  return { message: "OTP sent successfully" };
}

async function getLatestActiveSession(phone: string, otpType: OtpType) {
  return prisma.otpVerification.findFirst({
    where: {
      phone,
      otpType,
      verified: false,
      expiresAt: { gt: new Date() },
    },
    orderBy: { createdAt: "desc" },
  });
}

export async function verifyOtpSession(input: {
  phone: string;
  otp: string;
  otpType: OtpType;
  ip?: string;
}): Promise<OtpActionTokenPayload & { otpActionToken: string }> {
  const phone = normalizePhone(input.phone);
  const otp = input.otp.trim();

  const session = await getLatestActiveSession(phone, input.otpType);

  if (!session) {
    throw new OtpVerificationError("OTP expired or not found. Request a new OTP.");
  }

  if (session.lockedUntil && session.lockedUntil.getTime() > Date.now()) {
    const remainingMinutes = Math.ceil(
      (session.lockedUntil.getTime() - Date.now()) / 60000
    );
    throw new OtpVerificationError(
      `Too many failed attempts. Try again in ${remainingMinutes} minute(s).`
    );
  }

  let metadata: Record<string, unknown> = {};

  if (session.metadata) {
    try {
      metadata = JSON.parse(session.metadata) as Record<string, unknown>;
    } catch {
      metadata = {};
    }
  }

  const storedOtpHash =
    typeof metadata.otpHash === "string" ? metadata.otpHash : null;

  if (!storedOtpHash) {
    throw new OtpVerificationError("OTP expired or not found. Request a new OTP.");
  }

  const isValid = await verifyOtpHash(storedOtpHash, otp);

  if (!isValid) {
    const nextAttemptCount = session.attemptCount + 1;
    const lockedUntil =
      nextAttemptCount >= MAX_OTP_ATTEMPTS
        ? new Date(Date.now() + VERIFY_LOCK_MS)
        : null;

    await prisma.otpVerification.update({
      where: { id: session.id },
      data: {
        attemptCount: nextAttemptCount,
        lockedUntil,
      },
    });

    if (lockedUntil) {
      throw new OtpVerificationError(
        "Maximum OTP attempts exceeded. Verification locked for 15 minutes."
      );
    }

    throw new OtpVerificationError("Invalid OTP. Please try again.");
  }

  await prisma.otpVerification.update({
    where: { id: session.id },
    data: { verified: true },
  });

  await clearOtpSendCooldown(phone, input.otpType);

  await prisma.otpVerification.updateMany({
    where: {
      phone,
      otpType: input.otpType,
      verified: false,
      id: { not: session.id },
    },
    data: {
      expiresAt: new Date(),
    },
  });

  const payload: OtpActionTokenPayload = {
    phone,
    otpType: input.otpType,
    sessionId: session.sessionId,
    userId: typeof metadata.userId === "string" ? metadata.userId : undefined,
  };

  return {
    ...payload,
    otpActionToken: signOtpActionToken(payload),
  };
}

export async function consumeVerifiedSession(
  sessionId: string,
  otpType: OtpType
): Promise<void> {
  const session = await prisma.otpVerification.findUnique({
    where: { sessionId },
  });

  if (!session || !session.verified || session.otpType !== otpType) {
    throw new OtpVerificationError("OTP verification invalid or already used.");
  }

  await prisma.otpVerification.update({
    where: { id: session.id },
    data: {
      expiresAt: new Date(),
    },
  });
}

export function parseOtpMetadata(metadata: string | null): Record<string, unknown> {
  if (!metadata) {
    return {};
  }

  try {
    return JSON.parse(metadata) as Record<string, unknown>;
  } catch {
    return {};
  }
}
