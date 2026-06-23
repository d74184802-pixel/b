import { applyWinFee } from "../../utils/winFee";
import { computePayout, sampleCrashPoint } from "../../utils/aviator/aviatorMath";
import {
  getMinimumSystemReserve,
} from "../riskAnalysis.service";
import { getSystemWalletBalance } from "../systemWallet.service";
import { consumeForcedAviatorCrashPoint } from "./aviatorMaintenance.service";

export type AviatorBetRiskInput = {
  amount: number;
  autoCashOut: number | null;
};

/** House wallet delta if round ends at `crashPoint` (conservative: uncashed bets pay at crash). */
export function simulateAviatorHouseDelta(
  bets: AviatorBetRiskInput[],
  crashPoint: number,
  mode: "conservative" | "optimistic" = "conservative"
): number {
  let delta = 0;

  for (const bet of bets) {
    let payoutMultiplier = 0;

    if (crashPoint < 1.01) {
      payoutMultiplier = 0;
    } else if (bet.autoCashOut != null && bet.autoCashOut <= crashPoint) {
      payoutMultiplier = bet.autoCashOut;
    } else if (mode === "conservative") {
      payoutMultiplier = crashPoint;
    }

    if (payoutMultiplier >= 1.01) {
      const gross = computePayout(bet.amount, payoutMultiplier);
      const { netPayout, fee } = applyWinFee(gross);
      delta += bet.amount - netPayout + fee;
    } else {
      delta += bet.amount;
    }
  }

  return delta;
}

export function projectAviatorHouseBalance(
  systemBalance: number,
  bets: AviatorBetRiskInput[],
  crashPoint: number
): number {
  return systemBalance + simulateAviatorHouseDelta(bets, crashPoint, "conservative");
}

/** Highest crash (1.00–100.00) where conservative house balance stays at/above reserve. */
export function computeMaxSafeAviatorCrashPoint(
  systemBalance: number,
  minimumReserve: number,
  bets: AviatorBetRiskInput[]
): number {
  if (bets.length === 0) {
    return 100;
  }

  let maxSafe = 1;

  for (let cents = 100; cents <= 10_000; cents += 1) {
    const crashPoint = cents / 100;
    const remaining = projectAviatorHouseBalance(
      systemBalance,
      bets,
      crashPoint
    );

    if (remaining >= minimumReserve) {
      maxSafe = crashPoint;
    }
  }

  return maxSafe;
}

export async function resolveAviatorCrashPoint(
  bets: AviatorBetRiskInput[]
): Promise<{
  crashPoint: number;
  riskAdjusted: boolean;
  overrideReason: string | null;
}> {
  const forcedCrash = await consumeForcedAviatorCrashPoint();

  if (forcedCrash !== null) {
    return {
      crashPoint: forcedCrash,
      riskAdjusted: true,
      overrideReason: "ADMIN_FORCED_CRASH",
    };
  }

  const randomCrash = sampleCrashPoint();

  if (bets.length === 0) {
    return {
      crashPoint: randomCrash,
      riskAdjusted: false,
      overrideReason: null,
    };
  }

  const [systemBalance, minimumReserve] = await Promise.all([
    getSystemWalletBalance("aviator"),
    getMinimumSystemReserve(),
  ]);

  const maxSafeCrash = computeMaxSafeAviatorCrashPoint(
    systemBalance,
    minimumReserve,
    bets
  );

  if (randomCrash <= maxSafeCrash) {
    return {
      crashPoint: randomCrash,
      riskAdjusted: false,
      overrideReason: null,
    };
  }

  return {
    crashPoint: maxSafeCrash,
    riskAdjusted: true,
    overrideReason: "SYSTEM_BALANCE_PROTECTION",
  };
}
