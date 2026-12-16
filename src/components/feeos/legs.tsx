import { CircleDollarSign, Droplets, Flame, Users, Wallet, type LucideIcon } from "lucide-react";
import type { FlowOutput } from "@/components/DistributionFlow";
import { sol, type Leg, type LegType } from "@/lib/api";
import { short } from "@/lib/format";

export const LEG_META: Record<LegType, { name: string; icon: LucideIcon; blurb: string; min: number }> = {
  wallet: {
    name: "Send to wallet",
    icon: Wallet,
    blurb: "Pays SOL to any Solana wallet in the claim transaction.",
    min: 1_000_000,
  },
  buyback_burn: {
    name: "Buy back & burn",
    icon: Flame,
    blurb: "Buys your coin on Pump.fun or PumpSwap and burns exactly what was bought.",
    min: 1_000_000,
  },
  usdc: {
    name: "Swap to USDC",
    icon: CircleDollarSign,
    blurb: "Swaps SOL to USDC through Jupiter and delivers it to a wallet, such as a treasury.",
    min: 10_000_000,
  },
  holder_rewards: {
    name: "Holder rewards",
    icon: Users,
    blurb: "Pays SOL to your largest holders (up to 12 per run) in proportion to their balance at a finalized snapshot. Pool, curve, burn and program accounts are excluded. Holders whose share would be under 0.001 SOL are left out and their part goes to the others. If no snapshot can be taken, this share stays in your wallet for that run.",
    min: 1_000_000,
  },
  liquidity: {
    name: "Add liquidity",
    icon: Droplets,
    blurb: "Buys your coin with part of the share and deposits both sides into its PumpSwap pool. LP tokens stay in your wallet. Needs a graduated coin.",
    min: 10_000_000,
  },
};

export function legTitle(leg: Leg) {
  return "label" in leg ? leg.label : LEG_META[leg.type].name;
}

export function legSub(leg: Leg) {
  if (leg.type === "wallet") return short(leg.address, 5, 5);
  if (leg.type === "usdc") return `USDC → ${short(leg.address, 4, 4)}`;
  return LEG_META[leg.type].name;
}

// Mirrors the server's integer split so previews match what a run will do.
export function previewSplit(claim: bigint, legs: Leg[], graduated: boolean) {
  let assigned = 0n;
  let bps = 0;
  const rows = legs.map((leg) => {
    const lamports = (claim * BigInt(leg.bps)) / 10_000n;
    const skipped =
      lamports < BigInt(LEG_META[leg.type].min) || (leg.type === "liquidity" && !graduated);
    if (!skipped) assigned += lamports;
    bps += leg.bps;
    return { leg, lamports: skipped ? 0n : lamports, skipped };
  });
  return { rows, keep: claim - assigned, keepBps: 10_000 - bps };
}

export function flowOutputs(
  legs: Leg[],
  claimable: string | null,
  graduated: boolean,
): FlowOutput[] {
  const claim = claimable ? BigInt(claimable) : 0n;
  const { rows, keep, keepBps } = previewSplit(claim, legs, graduated);
  const outputs: FlowOutput[] = rows.map(({ leg, lamports, skipped }, i) => {
    const Icon = LEG_META[leg.type].icon;
    return {
      id: `${leg.type}-${i}`,
      label: legTitle(leg),
      pct: leg.bps / 100,
      amount: 0,
      token: "SOL",
      verified: false,
      icon: <Icon />,
      sub: claimable
        ? skipped
          ? leg.type === "liquidity" && !graduated
            ? "After graduation · kept for now"
            : "Below minimum · kept this run"
          : `${sol(lamports)} on next run`
        : legSub(leg),
    };
  });
  if (keepBps > 0 || (claimable && rows.some((r) => r.skipped)))
    outputs.push({
      id: "keep",
      label: "Stays in your wallet",
      pct: keepBps / 100,
      amount: 0,
      token: "SOL",
      verified: false,
      icon: <Wallet />,
      sub: claimable ? `${sol(keep)} on next run` : "Unassigned share",
    });
  return outputs;
}
