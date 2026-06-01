import dotenv from "dotenv";


if (process.env.NODE_ENV !== "production") {
  dotenv.config();
}

const requireEnv = (key: string): string => {
  const value = process.env[key];

  if (!value?.trim()) {
    throw new Error(`Missing required environment variable: ${key}`);
  }

  return value.trim();
};

export const env = {
  get nodeEnv(): string {
    return process.env.NODE_ENV ?? "development";
  },
  get port(): number {
    return Number(process.env.PORT ?? 5000);
  },
  jwtSecret: () => requireEnv("JWT_SECRET"),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? "7d",
  databaseUrl: () => requireEnv("DATABASE_URL"),
  corsOrigins: (): string[] => {
    const raw = process.env.CORS_ORIGINS ?? "http://localhost:3000";

    return raw
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean);
  },
  corsCredentials: process.env.CORS_CREDENTIALS === "true",
  trustProxy: process.env.TRUST_PROXY === "1",
  forceHttps: process.env.FORCE_HTTPS === "true",
  requestTimeoutMs: Number(process.env.REQUEST_TIMEOUT_MS ?? 30_000),
  isProduction: process.env.NODE_ENV === "production",
  fast2smsApiUrl: () => requireEnv("FAST2SMS_API_URL"),
  fast2smsSenderId: () => requireEnv("FAST2SMS_SENDER_ID"),
  fast2smsDltMessageId: () => requireEnv("FAST2SMS_DLT_MESSAGE_ID"),
};

export const validateSecurityEnv = (): void => {
  env.jwtSecret();
  env.databaseUrl();
  env.fast2smsApiUrl();
  env.fast2smsSenderId();
  env.fast2smsDltMessageId();

  const secretLength = env.jwtSecret().length;

  if (env.isProduction && secretLength < 32) {
    throw new Error(
      `JWT_SECRET must be at least 32 characters in production (current length: ${secretLength}). Set a longer value in Railway Variables.`
    );
  }

  console.info(
    `[OTP] SMS provider: Fast2SMS DLT (${env.fast2smsApiUrl()}, sender=${env.fast2smsSenderId()}, template=${env.fast2smsDltMessageId()})`
  );
};
