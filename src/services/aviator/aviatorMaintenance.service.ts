import { getAppSetting, setAppSetting } from "../appSetting.service";
import { APP_SETTING_KEYS } from "../../utils/aviator/aviator.constants";

export const isAviatorPaused = async (): Promise<boolean> => {
  const value = await getAppSetting(APP_SETTING_KEYS.aviatorPaused);

  return value === "true";
};

export const setAviatorPaused = async (paused: boolean): Promise<void> => {
  await setAppSetting(APP_SETTING_KEYS.aviatorPaused, paused ? "true" : "false");
};
