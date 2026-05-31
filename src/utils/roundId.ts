/** BW-{YYMMDD}-{roundNumber padded to 5 digits}, e.g. BW-260601-09324 */
export function buildCanonicalRoundId(
  roundNumber: number,
  at: Date = new Date()
): string {
  const yy = String(at.getFullYear()).slice(-2);
  const mm = String(at.getMonth() + 1).padStart(2, "0");
  const dd = String(at.getDate()).padStart(2, "0");
  const sequence = String(roundNumber).padStart(5, "0");

  return `BW-${yy}${mm}${dd}-${sequence}`;
}
