import { PublicKey } from "@solana/web3.js";

// A flow routes each claim of Pump.fun creator fees (SOL) by basis points.
// Whatever the legs leave unassigned stays in the creator's wallet.
export type Leg =
  | { type: "wallet"; label: string; address: string; bps: number }
  | { type: "usdc"; label: string; address: string; bps: number }
  | { type: "buyback_burn"; bps: number }
  | { type: "liquidity"; bps: number }
  | { type: "holder_rewards"; bps: number };

export type LegType = Leg["type"];

export const MAX_LEGS = 8;
export const TOTAL_BPS = 10_000;

// Below these amounts a leg is skipped and its share stays in the creator wallet:
// smaller transfers could fail on rent rules, and tiny swaps cost more than they move.
export const MIN_LEG_LAMPORTS: Record<LegType, bigint> = {
  wallet: 1_000_000n,
  buyback_burn: 1_000_000n,
  usdc: 10_000_000n,
  liquidity: 10_000_000n,
  holder_rewards: 1_000_000n,
};

export class LegError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

function address(value: unknown) {
  if (typeof value !== "string" || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value))
    return null;
  try {
    const key = new PublicKey(value);
    return key.toBase58() === value && PublicKey.isOnCurve(key.toBytes())
      ? value
      : null;
  } catch {
    return null;
  }
}

function label(value: unknown) {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/g, " ").trim();
  return text.length >= 1 && text.length <= 40 && !/[<>\u0000-\u001f]/.test(text)
    ? text
    : null;
}

export function parseLegs(input: unknown, owner: string): Leg[] {
  if (!Array.isArray(input) || input.length < 1 || input.length > MAX_LEGS)
    throw new LegError("invalid_legs", `A flow needs 1 to ${MAX_LEGS} destinations`);
  const legs: Leg[] = [];
  const seen = new Set<string>();
  let total = 0;
  for (const raw of input) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw))
      throw new LegError("invalid_legs", "Invalid destination");
    const item = raw as Record<string, unknown>;
    const bps = item.bps;
    if (typeof bps !== "number" || !Number.isInteger(bps) || bps < 1 || bps > TOTAL_BPS)
      throw new LegError("invalid_share", "Each share must be between 0.01% and 100%");
    total += bps;
    if (item.type === "wallet" || item.type === "usdc") {
      const to = address(item.address);
      const name = label(item.label);
      if (!to)
        throw new LegError("invalid_recipient", "Enter a valid Solana wallet address");
      if (to === owner)
        throw new LegError(
          "invalid_recipient",
          "Your own wallet already keeps any unassigned share",
        );
      if (!name) throw new LegError("invalid_label", "Name each destination (up to 40 characters)");
      const key = `${item.type}:${to}`;
      if (seen.has(key))
        throw new LegError("duplicate_recipient", "Each destination can appear once");
      seen.add(key);
      legs.push({ type: item.type, label: name, address: to, bps });
    } else if (item.type === "buyback_burn" || item.type === "liquidity" || item.type === "holder_rewards") {
      if (seen.has(item.type))
        throw new LegError("duplicate_recipient", "Each destination can appear once");
      seen.add(item.type);
      legs.push({ type: item.type, bps });
    } else {
      throw new LegError("invalid_legs", "Unsupported destination type");
    }
  }
  if (total > TOTAL_BPS)
    throw new LegError("invalid_share", "Shares add up to more than 100%");
  return legs;
}

export interface Allocation {
  leg: Leg | { type: "keep"; bps: number };
  lamports: bigint;
  skipped: boolean;
  reason?: string;
}

// Deterministic integer split: each leg gets floor(claim * bps / 10000);
// rounding dust and skipped legs stay with the creator.
export function allocate(claim: bigint, legs: readonly Leg[]): Allocation[] {
  if (claim < 0n) throw new Error("Negative claim");
  const out: Allocation[] = [];
  let assigned = 0n;
  let assignedBps = 0;
  for (const leg of legs) {
    const lamports = (claim * BigInt(leg.bps)) / BigInt(TOTAL_BPS);
    const skipped = lamports < MIN_LEG_LAMPORTS[leg.type];
    out.push({ leg, lamports: skipped ? 0n : lamports, skipped });
    if (!skipped) assigned += lamports;
    assignedBps += leg.bps;
  }
  out.push({
    leg: { type: "keep", bps: TOTAL_BPS - assignedBps },
    lamports: claim - assigned,
    skipped: false,
  });
  return out;
}
