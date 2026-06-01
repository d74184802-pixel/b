import { Prisma } from "@prisma/client";
import { prisma } from "../../config/prisma";
import { startAviatorLoop, stopAviatorLoop } from "./aviatorLoop.service";
import { setAviatorPaused } from "./aviatorMaintenance.service";

let aviatorEnabled = false;
let aviatorUnavailableReason: string | null = null;

const MIGRATION_HINT = "Run: npx prisma db push  (or: npx prisma migrate deploy)";

const isMissingAviatorTableError = (error: unknown): boolean => {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    return error.code === "P2021";
  }

  if (error instanceof Error) {
    const message = error.message.toLowerCase();
    return (
      message.includes("aviatorround") ||
      message.includes("aviatorbet") ||
      message.includes("does not exist") ||
      message.includes("relation")
    );
  }

  return false;
};

export const isAviatorEnabled = (): boolean => aviatorEnabled;

export const getAviatorUnavailableReason = (): string | null =>
  aviatorUnavailableReason;

export const probeAviatorSchema = async (): Promise<boolean> => {
  try {
    await prisma.$queryRaw`SELECT 1 FROM "AviatorRound" LIMIT 0`;
    await prisma.$queryRaw`SELECT 1 FROM "AviatorBet" LIMIT 0`;
    return true;
  } catch (error) {
    if (isMissingAviatorTableError(error)) {
      return false;
    }

    throw error;
  }
};

export const initializeAviator = async (): Promise<boolean> => {
  if (process.env.AVIATOR_DISABLED === "true") {
    aviatorEnabled = false;
    aviatorUnavailableReason = "Aviator disabled via AVIATOR_DISABLED=true";
    console.warn(`[aviator] ${aviatorUnavailableReason}`);
    return false;
  }

  const hasSchema = await probeAviatorSchema();

  if (!hasSchema) {
    aviatorEnabled = false;
    aviatorUnavailableReason = `Aviator tables missing. ${MIGRATION_HINT}`;
    console.warn(`[aviator] Disabled — ${aviatorUnavailableReason}`);
    return false;
  }

  try {
    const aviatorPaused = process.env.AVIATOR_PAUSED === "true";
    await setAviatorPaused(aviatorPaused);

    await startAviatorLoop();
    aviatorEnabled = true;
    aviatorUnavailableReason = aviatorPaused
      ? "Aviator paused (AVIATOR_PAUSED=true)"
      : null;

    console.info(
      `[aviator] Enabled${aviatorPaused ? " (paused — bets/cashout blocked)" : ""}`
    );

    return true;
  } catch (error) {
    stopAviatorLoop();
    aviatorEnabled = false;
    aviatorUnavailableReason = "Aviator failed to start";
    console.error("[aviator] Disabled — loop startup failed", error);
    return false;
  }
};
