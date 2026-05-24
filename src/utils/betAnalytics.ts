type BetAmountRow = {
  color: string | null;
  number: number | null;
  amount: number;
};

export type BetPlacementAnalytics = {
  RED: number;
  GREEN: number;
  VIOLET: number;
  numbers: number[];
  totalBetAmount: number;
  totalBets: number;
};

export const aggregateBetPlacements = (
  bets: BetAmountRow[]
): BetPlacementAnalytics => {
  const analytics: BetPlacementAnalytics = {
    RED: 0,
    GREEN: 0,
    VIOLET: 0,
    numbers: Array(10).fill(0),
    totalBetAmount: 0,
    totalBets: bets.length,
  };

  for (const bet of bets) {
    analytics.totalBetAmount += bet.amount;

    if (bet.color && ["RED", "GREEN", "VIOLET"].includes(bet.color)) {
      analytics[bet.color as "RED" | "GREEN" | "VIOLET"] += bet.amount;
    }

    if (bet.number !== null && bet.number !== undefined) {
      analytics.numbers[bet.number] += bet.amount;
    }
  }

  return analytics;
};
