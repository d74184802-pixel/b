/** Online agent sockets keyed by agent socket user id (see getAgentSocketUserId). */
const onlineSocketsByAgentUser = new Map<string, Set<string>>();

type PresenceChangeHandler = (agentId: string, isOnline: boolean) => void;

let onPresenceChange: PresenceChangeHandler | null = null;

export function setAgentPresenceChangeHandler(handler: PresenceChangeHandler | null): void {
  onPresenceChange = handler;
}

export const registerAgentSocket = (
  agentUserId: string,
  agentProfileId: string,
  socketId: string,
): void => {
  let sockets = onlineSocketsByAgentUser.get(agentUserId);
  const wasOnline = Boolean(sockets?.size);

  if (!sockets) {
    sockets = new Set();
    onlineSocketsByAgentUser.set(agentUserId, sockets);
  }

  sockets.add(socketId);

  if (!wasOnline) {
    onPresenceChange?.(agentProfileId, true);
  }
};

export const unregisterAgentSocket = (
  agentUserId: string,
  agentProfileId: string,
  socketId: string,
): void => {
  const sockets = onlineSocketsByAgentUser.get(agentUserId);

  if (!sockets?.has(socketId)) {
    return;
  }

  sockets.delete(socketId);

  if (sockets.size === 0) {
    onlineSocketsByAgentUser.delete(agentUserId);
    onPresenceChange?.(agentProfileId, false);
  }
};

export const isAgentUserOnline = (agentUserId: string): boolean =>
  (onlineSocketsByAgentUser.get(agentUserId)?.size ?? 0) > 0;
