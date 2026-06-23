import { prisma } from "../config/prisma";
import { env } from "../config/env";
import { ensureAdminPasscodeSetting } from "./adminPasscode.service";
import { ensurePatternSettings } from "./appSetting.service";
import { initializeActiveRound } from "./activeRound.service";
import { initializeBotBets } from "./botBets.service";
import { loadFollowQueueResultSetting } from "./followQueueResult.service";
import { initializeQueue } from "./resultQueue.service";
import { ensureAllSystemWallets } from "./systemWallet.service";

const maskDatabaseUrl = (url: string): string => {
  try {
    const parsed = new URL(url);
    if (parsed.password) {
      parsed.password = "****";
    }
    return parsed.toString();
  } catch {
    return "(invalid DATABASE_URL)";
  }
};

const isLocalDatabaseHost = (databaseUrl: string): boolean => {
  const lower = databaseUrl.toLowerCase();

  return (
    lower.includes("localhost") ||
    lower.includes("127.0.0.1") ||
    lower.includes("@host.docker.internal")
  );
};

export const logStartupDatabaseConfig = (): void => {
  const databaseUrl = process.env.DATABASE_URL?.trim();

  console.log(`[startup] NODE_ENV=${env.nodeEnv}`);
  console.log(`[startup] PORT=${env.port}`);

  if (!databaseUrl) {
    console.error(
      "[startup] DATABASE_URL is MISSING — set it in Railway Variables (reference Postgres DATABASE_URL)"
    );
    return;
  }

  try {
    const parsed = new URL(databaseUrl);
    console.log(
      `[startup] DATABASE host=${parsed.hostname} port=${parsed.port || "5432"}`
    );

    if (env.nodeEnv !== "development" && isLocalDatabaseHost(databaseUrl)) {
      console.error(
        "[startup] DATABASE_URL uses localhost but NODE_ENV is not development — fix Railway Variables"
      );
    }
  } catch {
    console.error("[startup] DATABASE_URL is not a valid URL");
  }
};

export const assertDatabaseConfigured = (): void => {
  const databaseUrl = process.env.DATABASE_URL?.trim();

  if (!databaseUrl) {
    throw new Error(
      "DATABASE_URL is not set. On Railway: add PostgreSQL and link DATABASE_URL to the backend service."
    );
  }

  if (env.nodeEnv !== "development" && isLocalDatabaseHost(databaseUrl)) {
    throw new Error(
      "DATABASE_URL points to localhost. On Railway use ${{Postgres.DATABASE_URL}} — not your local .env file."
    );
  }
};

export const connectDatabase = async (): Promise<void> => {
  assertDatabaseConfigured();

  try {
    await prisma.$connect();
    await prisma.$queryRaw`SELECT 1`;
    console.log(
      `Database connected (${maskDatabaseUrl(process.env.DATABASE_URL ?? "")})`
    );
  } catch (error) {
    console.error("Database connection failed.");
    console.error(
      "Railway: Project → PostgreSQL service → Variables → copy DATABASE_URL (or DATABASE_PRIVATE_URL) into your backend service variables."
    );
    throw error;
  }
};

export const bootstrapApplication = async (): Promise<void> => {
  await connectDatabase();
  await ensureAllSystemWallets();
  await ensureAdminPasscodeSetting();
  await ensurePatternSettings();
  await loadFollowQueueResultSetting();
  await initializeActiveRound();
  await initializeQueue();
  initializeBotBets();
};

export const disconnectDatabase = async (): Promise<void> => {
  await prisma.$disconnect();
};
