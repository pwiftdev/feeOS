import { ApiError } from "../api/http.ts";
import { parseLegs } from "../router/legs.ts";
export const FUNDING_LAMPORTS = 50_000_000;
export const FEE_RESERVE_LAMPORTS = 10_000_000;
// SOL kept for network fees. Balance above credit + carry + this target is paid through the split.
export const GAS_TARGET_LAMPORTS = FUNDING_LAMPORTS;
export const MAXIMUM_PAYOUT_LAMPORTS = 1_000_000_000;

export function automationPolicy(owner: string, input: unknown, threshold: unknown) {
  // Every destination type runs autonomously. Shares below 100% leave a remainder that the
  // worker pays to the creator, as a manual run keeps it in the creator wallet.
  const legs = parseLegs(input, owner);

  if (typeof threshold !== "number" || !Number.isSafeInteger(threshold) ||
    threshold < 2_000_000 || threshold > MAXIMUM_PAYOUT_LAMPORTS)
    throw new ApiError(422, "invalid_automation_threshold");

  return {
    legs,
    minimumClaimLamports: threshold,
    maximumPayoutLamports: MAXIMUM_PAYOUT_LAMPORTS,
    feeReserveLamports: FEE_RESERVE_LAMPORTS,
    gasTargetLamports: GAS_TARGET_LAMPORTS,
  };
}
