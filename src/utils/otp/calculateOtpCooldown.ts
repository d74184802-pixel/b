const COOLDOWN_SECONDS = [60, 180, 1800, 3600, 10800] as const;
const BLOCK_SECONDS = 86400;

export function calculateOtpCooldown(requestCount: number): number {
  if (requestCount <= 0) {
    return 0;
  }

  if (requestCount >= COOLDOWN_SECONDS.length + 1) {
    return BLOCK_SECONDS;
  }

  return COOLDOWN_SECONDS[requestCount - 1] ?? BLOCK_SECONDS;
}

export function getRemainingCooldownSeconds(
  requestCount: number,
  lastOtpSentAt: Date | null,
  blockedUntil: Date | null,
  now = new Date()
): number {
  if (blockedUntil && blockedUntil.getTime() > now.getTime()) {
    return Math.ceil((blockedUntil.getTime() - now.getTime()) / 1000);
  }

  if (!lastOtpSentAt || requestCount <= 0) {
    return 0;
  }

  const cooldownSeconds = calculateOtpCooldown(requestCount);

  if (cooldownSeconds >= BLOCK_SECONDS) {
    return Math.max(
      0,
      Math.ceil((lastOtpSentAt.getTime() + cooldownSeconds * 1000 - now.getTime()) / 1000)
    );
  }

  return Math.max(
    0,
    Math.ceil((lastOtpSentAt.getTime() + cooldownSeconds * 1000 - now.getTime()) / 1000)
  );
}
