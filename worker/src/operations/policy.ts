import { canonicalAddress } from "../workflows/plan.ts";
import { parseQuoteAmount } from "../workflows/index.ts";

interface PayoutLimit {
  minimumBaseUnits: string;
  maximumBaseUnits: string;
}

export function readPayoutLimit(
  raw: string | undefined,
  mint: string,
): PayoutLimit {
  let parsed: unknown;
  try {
    if (raw && raw.length <= 8_192) parsed = JSON.parse(raw);
  } catch {
    throw new Error("FEEOS_PAYOUT_LIMITS must be a JSON object keyed by mint");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    throw new Error(
      "Configure the project's payout limits before reserving funds",
    );
  const key = canonicalAddress(mint);
  const limits = parsed as Record<string, unknown>;
  const policy = key && Object.hasOwn(limits, mint) ? limits[mint] : null;
  if (!policy || typeof policy !== "object" || Array.isArray(policy))
    throw new Error("No payout limit is configured for this mint");
  const { minimumBaseUnits, maximumBaseUnits } = policy as Record<
    string,
    unknown
  >;
  if (
    typeof minimumBaseUnits !== "string" ||
    typeof maximumBaseUnits !== "string"
  )
    throw new Error("Payout limits must be smallest-unit integer strings");
  const min = parseQuoteAmount(minimumBaseUnits, 0);
  const max = parseQuoteAmount(maximumBaseUnits, 0);
  if (min === 0n || max < min)
    throw new Error("Payout limits must satisfy 0 < minimum <= maximum");
  return { minimumBaseUnits, maximumBaseUnits };
}
