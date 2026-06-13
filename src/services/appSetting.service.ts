import { prisma } from "../config/prisma";

export const APP_SETTING_KEYS = {
  currentPatternFamily: "currentPatternFamily",
  currentPatternIndex: "currentPatternIndex",
  minimumSystemReserve: "minimumSystemReserve",
  lastPatternFamily: "lastPatternFamily",
  consecutiveAaaaCycles: "consecutiveAaaaCycles",
  consecutiveBbbbCycles: "consecutiveBbbbCycles",
  activeRoundState: "activeRoundState",
  followQueueResult: "followQueueResult",
} as const;

export const DEFAULT_MINIMUM_SYSTEM_RESERVE = 5000;

export const getAppSetting = async (key: string): Promise<string | null> => {
  const setting = await prisma.appSetting.findUnique({ where: { key } });
  return setting?.value ?? null;
};

export const setAppSetting = async (key: string, value: string): Promise<void> => {
  await prisma.appSetting.upsert({
    where: { key },
    create: { key, value },
    update: { value },
  });
};

export const getAppSettingNumber = async (
  key: string,
  defaultValue: number
): Promise<number> => {
  const raw = await getAppSetting(key);

  if (raw === null) {
    return defaultValue;
  }

  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : defaultValue;
};

export const setAppSettingNumber = async (
  key: string,
  value: number
): Promise<void> => {
  await setAppSetting(key, String(value));
};

export const ensurePatternSettings = async (): Promise<void> => {
  const family = await getAppSetting(APP_SETTING_KEYS.currentPatternFamily);

  if (family === null) {
    await setAppSettingNumber(APP_SETTING_KEYS.currentPatternFamily, 1);
  }

  const index = await getAppSetting(APP_SETTING_KEYS.currentPatternIndex);

  if (index === null) {
    await setAppSettingNumber(APP_SETTING_KEYS.currentPatternIndex, 0);
  }

  const reserve = await getAppSetting(APP_SETTING_KEYS.minimumSystemReserve);

  if (reserve === null) {
    await setAppSettingNumber(
      APP_SETTING_KEYS.minimumSystemReserve,
      DEFAULT_MINIMUM_SYSTEM_RESERVE
    );
  }

  const aaaa = await getAppSetting(APP_SETTING_KEYS.consecutiveAaaaCycles);

  if (aaaa === null) {
    await setAppSettingNumber(APP_SETTING_KEYS.consecutiveAaaaCycles, 0);
  }

  const bbbb = await getAppSetting(APP_SETTING_KEYS.consecutiveBbbbCycles);

  if (bbbb === null) {
    await setAppSettingNumber(APP_SETTING_KEYS.consecutiveBbbbCycles, 0);
  }
};
