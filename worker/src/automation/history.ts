import type { Pool } from "pg";

// Automated cycles shown in the same shape as manual runs, so Activity and the Overview totals
// need no second code path. One run per finalized claim; the payout and leg transactions the
// worker sent afterwards, until the next claim, are its steps. Only finalized attempts appear.
interface Attempt {
  signature: string;
  mint: string;
  phase: string;
  legKey: string | null;
  effect: string;
  at: Date;
  flowVersion: number;
  owner: string;
  legs: { type: string; label?: string; address?: string; bps: number }[];
}

const short = (value: string) => `${value.slice(0, 4)}…${value.slice(-4)}`;

function describe(attempt: Attempt) {
  const { phase, legKey } = attempt;
  const none: Record<string, string> = {};
  if (phase === "claim") return { kind: "claim", text: "Claimed creator fees into the project wallet", details: none };
  if (phase === "payout") return { kind: "payout", text: "Paid the wallets in your split", details: none };
  if (legKey === "buyback_burn") return { kind: "buyback", text: "Bought back and burned the coin", details: none };
  if (legKey === "liquidity") return { kind: "liquidity", text: "Added liquidity", details: none };
  if (legKey === "holder_rewards") return { kind: "holders", text: "Paid holder rewards", details: none };
  if (legKey?.startsWith("usdc:"))
    return { kind: "usdc", text: `Swapped to USDC for ${short(legKey.slice(5))}`, details: { recipient: legKey.slice(5) } };
  return { kind: "payout", text: "Sent a payout", details: none };
}

export async function automationRuns(pool: Pool, by: { owner: string } | { mint: string }) {
  const [column, value] = "owner" in by ? ["a.owner_wallet", by.owner] : ["a.mint", by.mint];
  const { rows } = await pool.query<Attempt>(
    `SELECT t.signature, t.mint, t.operation->>'phase' AS phase, t.operation->>'legKey' AS "legKey",
            t.effect_lamports::text AS effect, t.settled_at AS at, a.flow_version AS "flowVersion", a.owner_wallet AS owner, a.legs
       FROM feeos_automation_attempts t JOIN feeos_automations a ON a.mint = t.mint
      WHERE ${column} = $1 AND t.state = 'finalized' AND t.operation->>'phase' IN ('claim', 'payout', 'leg')
      ORDER BY t.mint, t.settled_at, t.created_at`,
    [value],
  );
  const runs: ReturnType<typeof newRun>[] = [];
  let current: ReturnType<typeof newRun> | null = null;
  for (const attempt of rows) {
    if (attempt.phase === "claim") {
      current = newRun(attempt, attempt.owner);
      runs.push(current);
    }
    if (!current || current.mint !== attempt.mint) continue;
    const { kind, text, details } = describe(attempt);
    current.steps.push({
      kind, description: text, details, status: "confirmed", signature: attempt.signature, error: null,
    });
    current.updatedAt = attempt.at;
  }
  return runs.map((run) => ({ ...run, status: "completed" }));
}

function newRun(claim: Attempt, owner: string) {
  const lamports = BigInt(claim.effect);
  const assigned = claim.legs.reduce((sum, leg) => sum + leg.bps, 0);
  const allocations = claim.legs.map((leg) => ({
    type: leg.type,
    ...(leg.label ? { label: leg.label } : {}),
    ...(leg.address ? { address: leg.address } : {}),
    bps: leg.bps,
    lamports: ((lamports * BigInt(leg.bps)) / 10_000n).toString(),
    skipped: false,
  }));
  if (assigned < 10_000)
    allocations.push({ type: "keep", bps: 10_000 - assigned, lamports: ((lamports * BigInt(10_000 - assigned)) / 10_000n).toString(), skipped: false });
  return {
    id: `auto-${claim.signature.slice(0, 32)}`,
    wallet: owner,
    mint: claim.mint,
    flowVersion: claim.flowVersion,
    claimLamports: claim.effect,
    allocations,
    steps: [] as { kind: string; description: string; details: Record<string, string>; status: string; signature: string; error: null }[],
    status: "completed",
    createdAt: claim.at,
    updatedAt: claim.at,
    automated: true,
  };
}

// Per-coin totals of automated claims, for the public explorer list.
export async function automationTotals(pool: Pool) {
  const { rows } = await pool.query<{ mint: string; runs: number; routed: string; last: Date }>(
    `SELECT mint, COUNT(*)::int AS runs, SUM(effect_lamports)::text AS routed, MAX(settled_at) AS last
       FROM feeos_automation_attempts WHERE state = 'finalized' AND operation->>'phase' = 'claim' GROUP BY mint`,
  );
  return new Map(rows.map((row) => [row.mint, row]));
}
