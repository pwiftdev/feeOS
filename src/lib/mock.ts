import type { Automation, Commitment, ConfigChange, Project, ProjectData, Recipient, Transaction, Vault, Workflow } from "./types";
import { address, mulberry32, signature, b58 } from "./random";
import { mainRevenueFlow, TEMPLATES } from "./templates";
import { DAY, HOUR } from "./format";

export const DEMO_WALLET = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";

export const INTEGRATIONS = [
  { key: "techfun", name: "Tech.fun", group: "Revenue sources", description: "Claim creator rewards from Tech.fun launches.", mono: "T", color: "#111111" },
  { key: "pumpfun", name: "Pump.fun", group: "Revenue sources", description: "Route creator fees from Pump.fun and PumpSwap.", mono: "P", color: "#3aa86b" },
  { key: "bags", name: "Bags", group: "Revenue sources", description: "Collect creator royalties from Bags launches.", mono: "B", color: "#7a5af5" },
  { key: "meteora", name: "Meteora", group: "DeFi protocols", description: "Add liquidity to DLMM and DAMM pools.", mono: "M", color: "#e8562a" },
  { key: "jupiter", name: "Jupiter", group: "DeFi protocols", description: "Best-price swap routing for conversions.", mono: "J", color: "#1fa37a" },
  { key: "raydium", name: "Raydium", group: "DeFi protocols", description: "Provide liquidity to CPMM and CLMM pools.", mono: "R", color: "#5a4bd6" },
  { key: "squads", name: "Squads", group: "Treasury management", description: "Send distributions to multisig safes.", mono: "S", color: "#111111" },
  { key: "streamflow", name: "Streamflow", group: "Treasury management", description: "Vest payments as linear token streams.", mono: "S", color: "#2c6be0" },
  { key: "telegram", name: "Telegram", group: "Notifications", description: "Post execution receipts to a channel.", mono: "T", color: "#2a9fd8" },
  { key: "discord", name: "Discord", group: "Notifications", description: "Webhook alerts for distributions and changes.", mono: "D", color: "#5865f2" },
] as const;

const DEFAULT_INTEGRATIONS: ProjectData["integrations"] = {
  techfun: "available",
  pumpfun: "connected",
  bags: "available",
  meteora: "connected",
  jupiter: "connected",
  raydium: "planned",
  squads: "connected",
  streamflow: "available",
  telegram: "available",
  discord: "planned",
};

export const SEED_PROJECTS: Project[] = [
  {
    id: "p_feeos",
    name: "feeOS",
    ticker: "FEE",
    slug: "feeos",
    mint: "FEEo5Kq7xQm3vR8LtZpN2wYcHdA9sU4bJ6gTnEfXk1pw",
    website: "https://feeos.app",
    x: "feeOS",
    hue: 18,
    createdAt: Date.now() - 124 * DAY,
    isPublic: true,
  },
  {
    id: "p_lumen",
    name: "Lumen",
    ticker: "LUMN",
    slug: "lumen",
    mint: "LUMNb8Tq2VxR6pK3wHs9dYfJ4mC7aZnE5gUoQ1rXtLk",
    website: "https://lumen.example",
    x: "lumen_sol",
    hue: 210,
    createdAt: Date.now() - 71 * DAY,
    isPublic: true,
  },
  {
    id: "p_kiln",
    name: "Kiln Labs",
    ticker: "KILN",
    slug: "kiln",
    mint: "KiLNz4Rm9QwT2xV7pH3sLbN8dYcF6jA5gUeK1oXtMr",
    website: "https://kiln.example",
    x: "kilnlabs",
    hue: 152,
    createdAt: Date.now() - 38 * DAY,
    isPublic: true,
  },
];

interface GenCfg {
  seed: number;
  revenue: number;
  distributed: number;
  executions: number;
  ageDays: number;
  latest?: { deposit: number; split: number[] };
  vaultBalances: { dev: number; comm: number; liq: number };
}

const CFG: Record<string, GenCfg> = {
  p_feeos: {
    seed: 4242,
    revenue: 1284.72,
    distributed: 1000,
    executions: 1247,
    ageDays: 120,
    latest: { deposit: 12.48, split: [4, 2.5, 2, 1.5] },
    vaultBalances: { dev: 312.4, comm: 118.25, liq: 46.8 },
  },
  p_lumen: { seed: 977, revenue: 476.31, distributed: 402.1, executions: 418, ageDays: 70, vaultBalances: { dev: 118.4, comm: 41.2, liq: 22.9 } },
  p_kiln: { seed: 3131, revenue: 152.88, distributed: 120.4, executions: 96, ageDays: 37, vaultBalances: { dev: 31.1, comm: 12.6, liq: 8.4 } },
};

export function generateProjectData(project: Project, empty = false): ProjectData {
  const cfg = CFG[project.id];
  const rnd = mulberry32(cfg?.seed ?? project.createdAt % 100000);
  const now = Date.now();
  const recipients: Recipient[] = [
    { id: "r_dev", name: "Development Wallet", address: address(rnd), category: "development", kind: "wallet", verified: true, totalReceived: 0, createdAt: now - 110 * DAY },
    { id: "r_treasury", name: "Treasury Multisig", address: address(rnd), category: "treasury", kind: "multisig", verified: true, totalReceived: 0, note: "Squads · 3 of 5", createdAt: now - 110 * DAY },
    { id: "r_liq", name: "Meteora FEE–SOL Pool", address: address(rnd), category: "liquidity", kind: "protocol", verified: true, totalReceived: 0, createdAt: now - 108 * DAY },
    { id: "r_comm", name: "Community Vault", address: address(rnd), category: "community", kind: "vault", verified: true, totalReceived: 0, createdAt: now - 108 * DAY },
    { id: "r_mkt", name: "Marketing Wallet", address: address(rnd), category: "marketing", kind: "wallet", verified: false, totalReceived: 0, createdAt: now - 12 * DAY },
  ];
  if (project.ticker !== "FEE") recipients[2].name = `Meteora ${project.ticker}–SOL Pool`;

  const r = { dev: "r_dev", treasury: "r_treasury", liq: "r_liq", comm: "r_comm" };
  const main = mainRevenueFlow(r, "wf_main");
  if (empty) {
    main.status = "draft";
    main.publishedAt = undefined;
  }
  const workflows: Workflow[] = [main];
  if (!empty) {
    const g = TEMPLATES.find((t) => t.id === "guardrail")!.build(r, "Treasury Guardrail");
    g.id = "wf_guardrail";
    workflows.push(g);
  }

  const revenue = empty ? 0 : cfg.revenue;
  const distributed = empty ? 0 : cfg.distributed;
  const vaultBal = +(revenue - distributed).toFixed(2);
  const pcts = [0.4, 0.25, 0.2, 0.15];
  recipients.slice(0, 4).forEach((rc, i) => (rc.totalReceived = +(distributed * pcts[i]).toFixed(2)));

  const vaults: Vault[] = [
    {
      id: "v_main",
      name: "Main Revenue Vault",
      token: "SOL",
      balance: vaultBal,
      reserved: empty ? 0 : 40,
      pending: empty ? 0 : (cfg.latest?.deposit ?? 6.2),
      address: address(rnd),
      owner: "Creator wallet",
      ownerKind: "wallet",
      automation: empty ? "paused" : "active",
      workflowId: "wf_main",
      role: "revenue",
      createdAt: project.createdAt,
    },
    { id: "v_dev", name: "Development Vault", token: "SOL", balance: empty ? 0 : cfg.vaultBalances.dev, reserved: empty ? 0 : 25, pending: 0, address: address(rnd), owner: "Dev Multisig", ownerKind: "multisig", automation: "none", role: "development", createdAt: project.createdAt + DAY },
    { id: "v_comm", name: "Community Vault", token: "SOL", balance: empty ? 0 : cfg.vaultBalances.comm, reserved: 0, pending: empty ? 0 : 1.5, address: address(rnd), owner: "Community Multisig", ownerKind: "multisig", automation: empty ? "none" : "active", workflowId: undefined, role: "community", createdAt: project.createdAt + 2 * DAY },
    { id: "v_liq", name: "Liquidity Reserve", token: "SOL", balance: empty ? 0 : cfg.vaultBalances.liq, reserved: empty ? 0 : 10, pending: 0, address: address(rnd), owner: "Creator wallet", ownerKind: "wallet", automation: empty ? "none" : "active", role: "liquidity", createdAt: project.createdAt + 2 * DAY },
  ];
  // keep recipient addresses in sync with vaults for community
  recipients[3].address = vaults[2].address;

  const transactions: Transaction[] = [];
  if (!empty) {
    let t = now - 2 * 60_000;
    const names = ["Development", "Treasury", "Liquidity", "Community"];
    const txLabel = ["Development distribution", "Treasury allocation", "Liquidity allocation", "Community allocation"];
    const recIdx = [0, 1, 2, 3];
    const push = (tx: Omit<Transaction, "id" | "signature" | "fee">) =>
      transactions.push({ ...tx, id: `tx_${transactions.length}_${b58(6, rnd)}`, signature: signature(rnd), fee: 0.000025 + rnd() * 0.00002 });

    for (let c = 0; c < 22; c++) {
      const dep = c === 0 && cfg.latest ? cfg.latest.deposit : +(3 + rnd() * 18).toFixed(2);
      push({ type: "fee_deposit", label: "Creator fees deposited", counterparty: c % 5 === 3 ? "Manual deposit" : "Pump.fun creator fees", amount: dep, token: "SOL", time: t, status: "confirmed", vaultId: "v_main", workflowId: "wf_main" });
      t -= (8 + rnd() * 6) * 60_000;
      const distTotal = c === 0 && cfg.latest ? 10 : +(dep * (0.7 + rnd() * 0.3)).toFixed(2);
      const amts = c === 0 && cfg.latest ? cfg.latest.split : pcts.map((p) => +(distTotal * p).toFixed(2));
      const status: Transaction["status"] = c === 4 ? "failed" : "confirmed";
      amts.forEach((a, i) => {
        const rc = recipients[recIdx[i]];
        push({ type: "distribution", label: txLabel[i], counterparty: rc.name, counterpartyAddress: rc.address, amount: -a, token: "SOL", time: t + (3 - i) * 1500, status: i === 2 ? status : "confirmed", vaultId: "v_main", workflowId: "wf_main" });
      });
      if (c % 3 === 1) {
        const sAmt = amts[1];
        push({ type: "swap", label: "Swap SOL → USDC", counterparty: "Jupiter", amount: +(sAmt * 150 * 0.9992).toFixed(2), token: "USDC", time: t - 4000, status: "confirmed", vaultId: "v_main", workflowId: "wf_main" });
      }
      if (c % 6 === 2) {
        push({ type: "withdrawal", label: "Vault withdrawal", counterparty: "Dev Multisig", counterpartyAddress: address(rnd), amount: -+(10 + rnd() * 30).toFixed(2), token: "SOL", time: t - 3 * HOUR, status: "confirmed", vaultId: "v_dev" });
      }
      if (c % 7 === 5) {
        push({ type: "stream", label: "Contributor stream", counterparty: "Streamflow", amount: -+(2 + rnd() * 6).toFixed(2), token: "SOL", time: t - 5 * HOUR, status: "confirmed", vaultId: "v_comm" });
      }
      t -= (2 + rnd() * 9) * HOUR;
    }
    transactions.sort((a, b) => b.time - a.time);
    void names;
  }

  const automations: Automation[] = empty
    ? []
    : [
        { id: "a_1", name: "Distribute on every fee claim", workflowId: "wf_main", trigger: "on_deposit", threshold: 5, enabled: true, lastRun: now - 14 * 60_000, runs: 1104, successRate: 99.7 },
        { id: "a_2", name: "Weekly liquidity top-up", workflowId: "wf_main", trigger: "schedule", schedule: "weekly", enabled: true, lastRun: now - 3 * DAY, runs: 17, successRate: 100 },
        { id: "a_3", name: "Treasury guardrail check", workflowId: "wf_guardrail", trigger: "threshold", threshold: 100, enabled: true, lastRun: now - 9 * HOUR, runs: 96, successRate: 100 },
        { id: "a_4", name: "Daily community stream", workflowId: "wf_main", trigger: "schedule", schedule: "daily", enabled: true, lastRun: now - 5 * HOUR, runs: 30, successRate: 96.7 },
        { id: "a_5", name: "Hourly dust sweep", workflowId: "wf_main", trigger: "schedule", schedule: "hourly", enabled: false, lastRun: now - 12 * DAY, runs: 210, successRate: 98.1 },
      ];

  const commitments: Commitment[] = empty
    ? []
    : [
        { id: "c_1", label: "Development allocation", recipientId: "r_dev", pct: 40, durationDays: 180, startDate: now - 33 * DAY, status: "locked", vaultId: "v_main", createdAt: now - 33 * DAY },
        { id: "c_2", label: "Community allocation", recipientId: "r_comm", pct: 15, durationDays: 90, startDate: now - 61 * DAY, status: "locked", vaultId: "v_main", createdAt: now - 61 * DAY },
      ];

  const history: ConfigChange[] = empty
    ? []
    : [
        { id: "h_1", time: now - 6 * DAY, title: "Main Revenue Flow published", detail: "v7 · Development 40% · Treasury 25% · Liquidity 20% · Community 15%", kind: "publish", signature: signature(rnd) },
        { id: "h_2", time: now - 33 * DAY, title: "Commitment locked", detail: "Development allocation 40% for 180 days", kind: "commitment", signature: signature(rnd) },
        { id: "h_3", time: now - 41 * DAY, title: "Main Revenue Flow published", detail: "v6 · Treasury output now converts to USDC via Jupiter", kind: "publish", signature: signature(rnd) },
        { id: "h_4", time: now - 61 * DAY, title: "Commitment locked", detail: "Community allocation 15% for 90 days", kind: "commitment", signature: signature(rnd) },
        { id: "h_5", time: now - 88 * DAY, title: "Recipient added", detail: "Treasury Multisig (Squads, 3 of 5)", kind: "recipient", signature: signature(rnd) },
        { id: "h_6", time: now - 110 * DAY, title: "Vault created", detail: "Main Revenue Vault linked to Main Revenue Flow", kind: "vault", signature: signature(rnd) },
      ];

  return {
    totalRevenue: revenue,
    baselineRevenue: revenue,
    totalDistributed: distributed,
    executions: empty ? 0 : cfg.executions,
    seed: cfg?.seed ?? 7,
    vaults,
    recipients: empty ? recipients.slice(0, 4).map((x) => ({ ...x, totalReceived: 0, verified: false })) : recipients,
    transactions,
    workflows,
    automations,
    commitments,
    history,
    integrations: empty ? { ...DEFAULT_INTEGRATIONS, pumpfun: "available", meteora: "available", jupiter: "available", squads: "available" } : { ...DEFAULT_INTEGRATIONS },
  };
}

/** Hourly revenue series (deterministic), normalized to `total`. */
export function revenueSeries(seed: number, total: number, ageDays: number, extra = 0, growth30 = 18.42) {
  const hours = Math.max(24, Math.round(ageDays * 24));
  const rnd = mulberry32(seed * 7 + 13);
  const raw: number[] = [];
  let level = 1;
  for (let h = 0; h < hours; h++) {
    const day = h / 24;
    // launch spike decays, then organic growth
    const launch = 3.2 * Math.exp(-day / 6);
    const growth = 0.6 + 0.9 * (day / Math.max(1, ageDays));
    const diurnal = 0.75 + 0.35 * Math.sin(((h % 24) / 24) * Math.PI * 2 - 1.2);
    level = level * 0.92 + 0.08 * (0.6 + rnd() * 0.9);
    const spike = rnd() < 0.012 ? 2 + rnd() * 3 : 1;
    raw.push(Math.max(0.02, (launch + growth) * diurnal * level * spike));
  }
  // Calibrate so the trailing 30 days grow total revenue by `growth30` %.
  const win = Math.min(720, Math.floor(hours / 2));
  const head = raw.slice(0, hours - win).reduce((a, b) => a + b, 0) || 1;
  const tail = raw.slice(hours - win).reduce((a, b) => a + b, 0) || 1;
  const tailShare = growth30 / 100 / (1 + growth30 / 100);
  const series = raw.map((v, i) => (i < hours - win ? (v / head) * total * (1 - tailShare) : (v / tail) * total * tailShare));
  if (extra > 0) series[series.length - 1] += extra;
  return series;
}

export function ageDaysFor(projectId: string, createdAt: number) {
  return CFG[projectId]?.ageDays ?? Math.max(1, Math.round((Date.now() - createdAt) / DAY));
}

/** Weekly vault in/outflows for charts */
export function vaultFlows(seed: number, weeks = 12, scale = 1) {
  const rnd = mulberry32(seed + 99);
  return Array.from({ length: weeks }, (_, i) => {
    const d = new Date(Date.now() - (weeks - 1 - i) * 7 * DAY);
    const dep = (60 + rnd() * 70 + i * 6) * scale;
    const wd = (18 + rnd() * 40) * scale;
    return { week: d.toLocaleDateString("en-US", { month: "short", day: "numeric" }), deposits: +dep.toFixed(2), withdrawals: +(-wd).toFixed(2) };
  });
}
