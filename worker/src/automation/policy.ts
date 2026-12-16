import { ApiError } from "../api/http.ts";
import { MIN_LEG_LAMPORTS, parseLegs, TOTAL_BPS, type Leg } from "../router/legs.ts";

export type WalletLeg = Extract<Leg, { type: "wallet" }>;
export const FUNDING_LAMPORTS = 50_000_000;
export const FEE_RESERVE_LAMPORTS = 10_000_000;
// SOL kept for network fees. Balance above credit + carry + this target is paid through the split.
export const GAS_TARGET_LAMPORTS = FUNDING_LAMPORTS;
export const MAXIMUM_PAYOUT_LAMPORTS = 1_000_000_000;

export function automationPolicy(owner: string, input: unknown, threshold: unknown) {
  const legs = parseLegs(input, owner);
  const walletLegs = legs.filter((leg): leg is WalletLeg => leg.type === "wallet");
  if (walletLegs.length > 5 || walletLegs.length !== legs.length || legs.reduce((sum, leg) => sum + leg.bps, 0) !== TOTAL_BPS)
    throw new ApiError(422, "automation_wallet_splits_only");

  if (typeof threshold !== "number" || !Number.isSafeInteger(threshold) ||
    threshold < 2_000_000 || threshold > MAXIMUM_PAYOUT_LAMPORTS ||
    walletLegs.some((leg) => BigInt(threshold) * BigInt(leg.bps) / BigInt(TOTAL_BPS) < MIN_LEG_LAMPORTS.wallet))
    throw new ApiError(422, "invalid_automation_threshold");

  return {
    legs: walletLegs,
    minimumClaimLamports: threshold,
    maximumPayoutLamports: MAXIMUM_PAYOUT_LAMPORTS,
    feeReserveLamports: FEE_RESERVE_LAMPORTS,
    gasTargetLamports: GAS_TARGET_LAMPORTS,
  };
}
