import bcrypt from "bcrypt";
import { prisma } from "../config/prisma";

export const ADMIN_PASSCODE_SETTING_KEY = "admin_passcode_hash";
const DEFAULT_ADMIN_PASSCODE = "123456";

export const ensureAdminPasscodeSetting = async (): Promise<void> => {
  const existing = await prisma.appSetting.findUnique({
    where: { key: ADMIN_PASSCODE_SETTING_KEY },
  });

  if (existing) {
    return;
  }

  const hash = await bcrypt.hash(DEFAULT_ADMIN_PASSCODE, 10);

  await prisma.appSetting.create({
    data: {
      key: ADMIN_PASSCODE_SETTING_KEY,
      value: hash,
    },
  });
};

export const verifyAdminPasscode = async (passcode: string): Promise<boolean> => {
  await ensureAdminPasscodeSetting();

  const setting = await prisma.appSetting.findUnique({
    where: { key: ADMIN_PASSCODE_SETTING_KEY },
  });

  if (!setting) {
    return false;
  }

  return bcrypt.compare(passcode, setting.value);
};

export const updateAdminPasscode = async (newPasscode: string): Promise<void> => {
  const hash = await bcrypt.hash(newPasscode, 10);

  await prisma.appSetting.upsert({
    where: { key: ADMIN_PASSCODE_SETTING_KEY },
    create: {
      key: ADMIN_PASSCODE_SETTING_KEY,
      value: hash,
    },
    update: {
      value: hash,
    },
  });
};
