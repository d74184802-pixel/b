/** Parse a PostgreSQL integer account ID without accepting partial or overflowing values. */
export function parsePublicUserId(value: string): number | null {
  if (!/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 && parsed <= 2147483647 ? parsed : null;
}
