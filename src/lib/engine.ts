import { MODULE_MAP } from "./modules";
import type { FlowNodeData, StoredEdge, Token } from "./types";
import { SOL_PRICE } from "./format";

type N = { id: string; data: FlowNodeData };

export interface SimContext {
  treasuryBalance: number;
  vaultBalance: number;
  solPrice?: number;
}

export interface SimStep {
  nodeId: string;
  level: number;
  amountIn: number;
  token: Token;
  note: string;
  kind: "pass" | "split" | "convert" | "hold" | "deliver";
}

export interface SimResult {
  nodeId: string;
  label: string;
  amount: number;
  token: Token;
  solEquivalent: number;
  recipientId?: string;
  moduleType: string;
}

export interface SimOutput {
  levels: string[][];
  nodeAmount: Record<string, { amount: number; token: Token }>;
  edgeAmount: Record<string, { amount: number; token: Token }>;
  steps: SimStep[];
  results: SimResult[];
  held: { nodeId: string; amount: number; reason: string }[];
  networkFees: number;
  txCount: number;
  swaps: { from: Token; to: Token; amountIn: number; amountOut: number; rate: number; impact: number }[];
  warnings: string[];
  sourceCount: number;
}

const FEE_BASE = 0.000005;
const FEE_PRIORITY = 0.00002;

export function isTerminalType(t: string) {
  return MODULE_MAP[t as keyof typeof MODULE_MAP]?.category === "destination";
}

/** Longest-path levels from source nodes, ignoring cycles. */
export function computeLevels(nodes: N[], edges: StoredEdge[]) {
  const indeg: Record<string, number> = {};
  const out: Record<string, string[]> = {};
  nodes.forEach((n) => {
    indeg[n.id] = 0;
    out[n.id] = [];
  });
  edges.forEach((e) => {
    if (indeg[e.target] === undefined || out[e.source] === undefined) return;
    indeg[e.target]++;
    out[e.source].push(e.target);
  });
  const level: Record<string, number> = {};
  const q: string[] = nodes.filter((n) => indeg[n.id] === 0).map((n) => n.id);
  q.forEach((id) => (level[id] = 0));
  const deg = { ...indeg };
  const order: string[] = [];
  while (q.length) {
    const id = q.shift()!;
    order.push(id);
    for (const t of out[id]) {
      level[t] = Math.max(level[t] ?? 0, (level[id] ?? 0) + 1);
      deg[t]--;
      if (deg[t] === 0) q.push(t);
    }
  }
  // nodes in cycles: append
  nodes.forEach((n) => {
    if (!order.includes(n.id)) {
      order.push(n.id);
      level[n.id] = level[n.id] ?? 0;
    }
  });
  return { order, level, out };
}

export function evaluateCondition(d: FlowNodeData, incoming: number, ctx: SimContext) {
  const v =
    d.condMetric === "treasury_balance"
      ? ctx.treasuryBalance
      : d.condMetric === "vault_balance"
        ? ctx.vaultBalance
        : d.condMetric === "sol_price"
          ? (ctx.solPrice ?? SOL_PRICE)
          : incoming;
  const ok = d.condOp === "gt" ? v > (d.condValue ?? 0) : v < (d.condValue ?? 0);
  return { ok, value: v, pct: ok ? (d.thenPct ?? 0) : (d.elsePct ?? 0) };
}

export function runFlow(nodes: N[], edges: StoredEdge[], amount: number, ctx: SimContext): SimOutput {
  const { order, level, out } = computeLevels(nodes, edges);
  const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
  const nodeAmount: SimOutput["nodeAmount"] = {};
  const edgeAmount: SimOutput["edgeAmount"] = {};
  const steps: SimStep[] = [];
  const results: SimResult[] = [];
  const held: SimOutput["held"] = [];
  const swaps: SimOutput["swaps"] = [];
  const warnings: string[] = [];
  let networkFees = 0;
  let txCount = 0;

  const sources = nodes.filter((n) => MODULE_MAP[n.data.moduleType]?.category === "source" && n.data.enabled);
  const entry = sources.length ? sources : nodes.filter((n) => n.data.moduleType === "vault");
  if (!entry.length) warnings.push("No enabled revenue source in this workflow.");
  const per = entry.length ? amount / entry.length : 0;
  entry.forEach((n) => (nodeAmount[n.id] = { amount: per, token: "SOL" }));

  const outEdges = (id: string) => edges.filter((e) => e.source === id && byId[e.target]);

  const send = (e: StoredEdge, amt: number, token: Token) => {
    edgeAmount[e.id] = { amount: (edgeAmount[e.id]?.amount ?? 0) + amt, token };
    const cur = nodeAmount[e.target];
    nodeAmount[e.target] = { amount: (cur?.amount ?? 0) + amt, token };
  };

  for (const id of order) {
    const n = byId[id];
    const inc = nodeAmount[id];
    if (!n || !inc || inc.amount <= 0) continue;
    const d = n.data;
    const def = MODULE_MAP[d.moduleType];
    const lv = level[id] ?? 0;
    const A = inc.amount;
    const T = inc.token;

    if (!d.enabled) {
      held.push({ nodeId: id, amount: A, reason: `${d.label} is disabled` });
      steps.push({ nodeId: id, level: lv, amountIn: A, token: T, kind: "hold", note: "Module disabled — funds remain in vault" });
      continue;
    }

    const outs = outEdges(id);

    if (d.moduleType === "split") {
      const outputs = d.outputs ?? [];
      let allocated = 0;
      outputs.forEach((o) => {
        const amt = (A * o.pct) / 100;
        const es = outs.filter((e) => e.sourceHandle === o.id);
        if (!es.length) {
          if (amt > 0) held.push({ nodeId: id, amount: amt, reason: `${o.label} output not connected` });
          return;
        }
        allocated += amt;
        es.forEach((e) => send(e, amt / es.length, T));
      });
      const total = outputs.reduce((s, o) => s + o.pct, 0);
      if (Math.abs(total - 100) > 0.001) warnings.push(`${d.label} allocates ${total}% (must equal 100%).`);
      if (total < 100) held.push({ nodeId: id, amount: (A * (100 - total)) / 100, reason: "Unallocated percentage" });
      steps.push({ nodeId: id, level: lv, amountIn: A, token: T, kind: "split", note: `Split into ${outputs.length} outputs (${allocated.toFixed(2)} ${T} routed)` });
      continue;
    }

    if (d.moduleType === "conditional") {
      const r = evaluateCondition(d, A, ctx);
      const primary = outs.filter((e) => e.sourceHandle === "then");
      const rest = outs.filter((e) => e.sourceHandle === "else");
      const pAmt = (A * r.pct) / 100;
      const rAmt = A - pAmt;
      if (primary.length) primary.forEach((e) => send(e, pAmt / primary.length, T));
      else held.push({ nodeId: id, amount: pAmt, reason: "Condition target not connected" });
      if (rest.length) rest.forEach((e) => send(e, rAmt / rest.length, T));
      else if (rAmt > 0) held.push({ nodeId: id, amount: rAmt, reason: "Remainder output not connected" });
      steps.push({
        nodeId: id,
        level: lv,
        amountIn: A,
        token: T,
        kind: "split",
        note: `Condition ${r.ok ? "met" : "not met"} (${r.value.toFixed(2)}) → ${r.pct}% to ${d.condTargetLabel ?? "target"}`,
      });
      continue;
    }

    let outAmt = A;
    let outTok: Token = T;
    let note = "Passed through";
    let kind: SimStep["kind"] = "pass";

    if (d.moduleType === "threshold") {
      if (A < (d.threshold ?? 0)) {
        held.push({ nodeId: id, amount: A, reason: `Below ${d.threshold} SOL threshold — accumulates` });
        steps.push({ nodeId: id, level: lv, amountIn: A, token: T, kind: "hold", note: `Below threshold of ${d.threshold} SOL — held` });
        continue;
      }
      note = `Threshold of ${d.threshold} SOL met`;
    } else if (d.moduleType === "spending_limit") {
      const lim = d.limit ?? Infinity;
      if (A > lim) {
        held.push({ nodeId: id, amount: A - lim, reason: `Exceeds ${lim} SOL/${d.limitPeriod} limit` });
        outAmt = lim;
        note = `Capped at ${lim} SOL per ${d.limitPeriod}`;
      } else note = `Within ${lim} SOL/${d.limitPeriod} limit`;
    } else if (d.moduleType === "schedule") {
      note = `Batched for ${d.cron} execution`;
    } else if (d.moduleType === "swap") {
      const from = T;
      const to = d.toToken ?? "USDC";
      const impact = Math.min(0.6, 0.02 + A * 0.0012); // %
      let rate = 1;
      if (from === "SOL" && to === "USDC") rate = SOL_PRICE;
      else if (from === "USDC" && to === "SOL") rate = 1 / SOL_PRICE;
      else if (to === "FEE") rate = from === "SOL" ? SOL_PRICE / 0.0042 : 1 / 0.0042;
      outAmt = A * rate * (1 - impact / 100);
      outTok = to;
      swaps.push({ from, to, amountIn: A, amountOut: outAmt, rate, impact });
      networkFees += 0.00015;
      txCount++;
      kind = "convert";
      note = `Swapped ${A.toFixed(2)} ${from} → ${outAmt.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${to}`;
    } else if (def?.category === "source") {
      note = "Revenue received";
    } else if (d.moduleType === "vault") {
      note = "Deposited to vault";
    } else if (d.moduleType === "add_liquidity") {
      networkFees += 0.0004;
      txCount++;
      note = `Added to ${d.protocol ?? "pool"} ${d.pool ?? ""}`.trim();
    } else if (d.moduleType === "stream") {
      networkFees += 0.0002;
      txCount++;
      note = `Stream created over ${d.streamDays} days`;
    } else if (d.moduleType === "burn") {
      networkFees += 0.00025;
      txCount++;
      note = "Bought back and burned";
    }

    if (!outs.length) {
      // terminal
      networkFees += FEE_BASE + FEE_PRIORITY;
      txCount++;
      const solEq = outTok === "USDC" ? outAmt / SOL_PRICE : outTok === "FEE" ? (outAmt * 0.0042) / SOL_PRICE : outAmt;
      results.push({ nodeId: id, label: d.label, amount: outAmt, token: outTok, solEquivalent: solEq, recipientId: d.recipientId, moduleType: d.moduleType });
      steps.push({ nodeId: id, level: lv, amountIn: A, token: T, kind: "deliver", note: kind === "convert" ? note : `Received ${outAmt.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${outTok}` });
      if (!isTerminalType(d.moduleType) && !["add_liquidity", "burn", "stream", "swap", "bounty", "fund_treasury", "transfer", "multisig_send"].includes(d.moduleType)) {
        warnings.push(`${d.label} has no outgoing connection.`);
      }
      continue;
    }
    steps.push({ nodeId: id, level: lv, amountIn: A, token: T, kind, note });
    outs.forEach((e) => send(e, outAmt / outs.length, outTok));
  }

  const maxLevel = Math.max(0, ...Object.values(level));
  const levels: string[][] = Array.from({ length: maxLevel + 1 }, () => []);
  order.forEach((id) => {
    if (nodeAmount[id]) levels[level[id] ?? 0].push(id);
  });

  return { levels: levels.filter((l) => l.length), nodeAmount, edgeAmount, steps, results, held, networkFees, txCount, swaps, warnings, sourceCount: entry.length };
}

export interface ValidationIssue {
  nodeId?: string;
  message: string;
  severity: "error" | "warning";
}

export function validateFlow(nodes: N[], edges: StoredEdge[]): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const hasSource = nodes.some((n) => MODULE_MAP[n.data.moduleType]?.category === "source");
  if (!hasSource) issues.push({ message: "Add at least one revenue source.", severity: "error" });
  if (!nodes.some((n) => isTerminalType(n.data.moduleType) || ["add_liquidity", "burn", "stream"].includes(n.data.moduleType)))
    issues.push({ message: "Add at least one destination.", severity: "error" });
  nodes.forEach((n) => {
    if (n.data.moduleType === "split") {
      const t = (n.data.outputs ?? []).reduce((s, o) => s + o.pct, 0);
      if (Math.abs(t - 100) > 0.001) issues.push({ nodeId: n.id, message: `${n.data.label} allocates ${t}% — must equal 100%.`, severity: "error" });
      (n.data.outputs ?? []).forEach((o) => {
        if (!edges.some((e) => e.source === n.id && e.sourceHandle === o.id)) issues.push({ nodeId: n.id, message: `${n.data.label}: “${o.label}” output is not connected.`, severity: "error" });
      });
    }
    const cat = MODULE_MAP[n.data.moduleType]?.category;
    const hasIn = edges.some((e) => e.target === n.id);
    const hasOut = edges.some((e) => e.source === n.id);
    if (cat !== "source" && !hasIn) issues.push({ nodeId: n.id, message: `${n.data.label} has no incoming connection.`, severity: "warning" });
    if (cat === "source" && !hasOut) issues.push({ nodeId: n.id, message: `${n.data.label} is not connected.`, severity: "warning" });
    if (["wallet", "squads", "treasury_vault", "community_vault"].includes(n.data.moduleType) && !n.data.recipientId && !n.data.address)
      issues.push({ nodeId: n.id, message: `${n.data.label} has no recipient address.`, severity: "error" });
  });
  return issues;
}
