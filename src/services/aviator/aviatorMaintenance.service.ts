import { getAppSetting, setAppSetting } from "../appSetting.service";
import { APP_SETTING_KEYS } from "../../utils/aviator/aviator.constants";

export const normalizeAviatorCrashPoint = (value: number): number | null => {
  if (!Number.isFinite(value) || value < 1 || value > 100) {
    return null;
  }

  return Math.floor(value * 100) / 100;
};

export const isAviatorPaused = async (): Promise<boolean> => {
  const value = await getAppSetting(APP_SETTING_KEYS.aviatorPaused);

  return value === "true";
};

export const setAviatorPaused = async (paused: boolean): Promise<void> => {
  await setAppSetting(APP_SETTING_KEYS.aviatorPaused, paused ? "true" : "false");
};

export const getForcedAviatorCrashPoint = async (): Promise<number | null> => {
  const raw = await getAppSetting(APP_SETTING_KEYS.aviatorForcedCrash);

  if (!raw?.trim()) {
    return null;
  }

  return normalizeAviatorCrashPoint(Number(raw));
};

export const setForcedAviatorCrashPoint = async (
  crashPoint: number
): Promise<number> => {
  const normalized = normalizeAviatorCrashPoint(crashPoint);

  if (normalized === null) {
    throw new Error("crashPoint must be between 1 and 100");
  }

  await setAppSetting(
    APP_SETTING_KEYS.aviatorForcedCrash,
    String(normalized)
  );

  return normalized;
};

export const clearForcedAviatorCrashPoint = async (): Promise<void> => {
  await setAppSetting(APP_SETTING_KEYS.aviatorForcedCrash, "");
};

export const consumeForcedAviatorCrashPoint = async (): Promise<number | null> => {
  const forced = await getForcedAviatorCrashPoint();

  if (forced === null) {
    return null;
  }

  await clearForcedAviatorCrashPoint();
  return forced;
};
