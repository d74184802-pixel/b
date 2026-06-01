/** Platform fee deducted from gross winnings (not stake). */
export const WIN_PLATFORM_FEE_RATE = 0.1;

export const roundMoney = (value: number): number =>
  Math.round(value * 100) / 100;

export function applyWinFee(grossWin: number): {
  grossWin: number;
  netPayout: number;
  fee: number;
} {
  if (grossWin <= 0) {
    return { grossWin: 0, netPayout: 0, fee: 0 };
  }

  const fee = roundMoney(grossWin * WIN_PLATFORM_FEE_RATE);
  const netPayout = roundMoney(grossWin - fee);

  return { grossWin, netPayout, fee };
}
