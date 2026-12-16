import type { Allocation, LegType, Run } from "@/lib/api";
import { LEG_META } from "./legs";

export interface DestinationTotal {
  key: string;
  type: LegType | "keep";
  label: string;
  lamports: bigint;
}

export interface RunStats {
  claimed: bigint;
  confirmedRuns: number;
  transactions: number;
  burnedTokens: number;
  usdcAtLeast: number;
  usdcExpected: number;
  liquidityLamports: bigint;
  destinations: DestinationTotal[];
  series: { t: number; v: number }[];
}

// Only counts what a confirmed transaction actually delivered.
function delivered(run: Run, a: Allocation) {
  if (a.skipped) return false;
  const claim = run.steps[0]?.status === "confirmed";
  if (a.type === "wallet" || a.type === "holder_rewards" || a.type === "keep") return claim;
  const kind = a.type === "buyback_burn" ? "buyback" : a.type;
  return run.steps.some(
    (s) => s.kind === kind && s.status === "confirmed" && (a.type !== "usdc" || s.details.recipient === a.address),
  );
}

export function runStats(runs: Run[]): RunStats {
  const ordered = [...runs].sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt));
  const dest = new Map<string, DestinationTotal>();
  let claimed = 0n;
  let confirmedRuns = 0;
  let transactions = 0;
  let burnedTokens = 0;
  let usdcAtLeast = 0;
  let usdcExpected = 0;
  let liquidityLamports = 0n;
  const series: { t: number; v: number }[] = [];
  for (const run of ordered) {
    transactions += run.steps.filter((s) => s.status === "confirmed").length;
    for (const s of run.steps) {
      if (s.status !== "confirmed") continue;
      if (s.kind === "buyback") burnedTokens += Number(s.details.burnBaseUnits ?? 0) / 10 ** Number(s.details.decimals ?? 6);
      if (s.kind === "usdc") {
        usdcAtLeast += Number(s.details.minimumUsdcBaseUnits ?? 0) / 1e6;
        usdcExpected += Number(s.details.expectedUsdcBaseUnits ?? 0) / 1e6;
      }
    }
    if (run.steps[0]?.status !== "confirmed") continue;
    confirmedRuns++;
    claimed += BigInt(run.claimLamports);
    series.push({ t: +new Date(run.createdAt), v: Number(claimed) / 1e9 });
    for (const a of run.allocations) {
      if (!delivered(run, a)) continue;
      const key = a.type === "wallet" || a.type === "usdc" ? `${a.type}:${a.address}` : a.type;
      const label = a.type === "keep" ? "Stayed with you" : a.label ?? LEG_META[a.type].name;
      const cur = dest.get(key) ?? { key, type: a.type, label, lamports: 0n };
      cur.lamports += BigInt(a.lamports);
      dest.set(key, cur);
      if (a.type === "liquidity") liquidityLamports += BigInt(a.lamports);
    }
  }
  return {
    claimed,
    confirmedRuns,
    transactions,
    burnedTokens,
    usdcAtLeast,
    usdcExpected,
    liquidityLamports,
    destinations: [...dest.values()].sort((a, b) => (b.lamports > a.lamports ? 1 : -1)),
    series,
  };
}
