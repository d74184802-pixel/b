import {
  APP_SETTING_KEYS,
  getAppSetting,
  setAppSetting,
} from "./appSetting.service";

let followQueueResultEnabled = false;

export const loadFollowQueueResultSetting = async (): Promise<boolean> => {
  const raw = await getAppSetting(APP_SETTING_KEYS.followQueueResult);
  followQueueResultEnabled = raw === "true";
  return followQueueResultEnabled;
};

export const isFollowQueueResultEnabled = (): boolean => followQueueResultEnabled;

export const setFollowQueueResultEnabled = async (
  enabled: boolean
): Promise<boolean> => {
  followQueueResultEnabled = enabled;
  await setAppSetting(APP_SETTING_KEYS.followQueueResult, enabled ? "true" : "false");
  return followQueueResultEnabled;
};
