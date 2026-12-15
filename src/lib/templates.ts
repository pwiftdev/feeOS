import type { FlowNodeData, ModuleType, StoredEdge, StoredNode, Workflow } from "./types";
import { MODULE_MAP } from "./modules";
import { uid } from "./random";

export interface BranchSpec {
  label: string;
  pct: number;
  recipientId?: string;
  dest: { type: ModuleType; label: string; extra?: Partial<FlowNodeData> };
  via?: { type: ModuleType; label: string; extra?: Partial<FlowNodeData> };
}

const COL = [0, 290, 570, 880, 1190];
const ROW = 150;

export function node(id: string, type: ModuleType, label: string, x: number, y: number, extra: Partial<FlowNodeData> = {}): StoredNode {
  return {
    id,
    type: type === "vault" ? "vault" : "module",
    position: { x, y },
    data: { moduleType: type, label, enabled: true, ...MODULE_MAP[type].defaults, ...extra } as FlowNodeData,
  };
}

export function edge(source: string, target: string, sourceHandle?: string): StoredEdge {
  return { id: `e_${source}_${sourceHandle ?? "o"}_${target}`, source, target, sourceHandle: sourceHandle ?? null, targetHandle: null };
}

export function buildSplitFlow(opts: {
  id?: string;
  name: string;
  sourceLabel?: string;
  sourcePlatform?: string;
  branches: BranchSpec[];
  status?: "draft" | "active";
  prefix?: string;
}): Workflow {
  const p = opts.prefix ?? uid("n").slice(-5);
  const nodes: StoredNode[] = [];
  const edges: StoredEdge[] = [];
  const src = `${p}_src`;
  const vault = `${p}_vault`;
  const split = `${p}_split`;
  const n = opts.branches.length;
  nodes.push(node(src, "creator_fees", opts.sourceLabel ?? "Creator Fees", COL[0], 0, { sourcePlatform: opts.sourcePlatform ?? "Pump.fun" }));
  nodes.push(node(vault, "vault", "feeOS Vault", COL[1], -10));
  const outputs = opts.branches.map((b, i) => ({ id: `${p}_o${i}`, label: b.label, pct: b.pct, recipientId: b.recipientId }));
  nodes.push(node(split, "split", "Percentage Split", COL[2], 0, { outputs }));
  edges.push(edge(src, vault), edge(vault, split));
  opts.branches.forEach((b, i) => {
    const y = (i - (n - 1) / 2) * ROW;
    const handle = outputs[i].id;
    if (b.via) {
      const viaId = `${p}_via${i}`;
      const destId = `${p}_d${i}`;
      nodes.push(node(viaId, b.via.type, b.via.label, COL[3], y, b.via.extra));
      nodes.push(node(destId, b.dest.type, b.dest.label, COL[4], y, { recipientId: b.recipientId, ...b.dest.extra }));
      edges.push(edge(split, viaId, handle), edge(viaId, destId));
    } else {
      const destId = `${p}_d${i}`;
      nodes.push(node(destId, b.dest.type, b.dest.label, COL[3], y, { recipientId: b.recipientId, ...b.dest.extra }));
      edges.push(edge(split, destId, handle));
    }
  });
  const now = Date.now();
  return {
    id: opts.id ?? uid("wf"),
    name: opts.name,
    status: opts.status ?? "draft",
    nodes,
    edges,
    updatedAt: now,
    savedAt: now,
    version: 1,
  };
}

export type RecipientIds = { dev?: string; treasury?: string; liq?: string; comm?: string };

export function mainRevenueFlow(r: RecipientIds, id = "wf_main"): Workflow {
  const wf = buildSplitFlow({
    id,
    name: "Main Revenue Flow",
    prefix: "m",
    status: "active",
    branches: [
      { label: "Development", pct: 40, recipientId: r.dev, dest: { type: "wallet", label: "Development Wallet" } },
      {
        label: "Treasury",
        pct: 25,
        recipientId: r.treasury,
        via: { type: "swap", label: "Swap SOL → USDC", extra: { fromToken: "SOL", toToken: "USDC", slippage: 0.5 } },
        dest: { type: "squads", label: "Treasury Multisig", extra: { token: "USDC" } },
      },
      { label: "Liquidity", pct: 20, recipientId: r.liq, dest: { type: "add_liquidity" as ModuleType, label: "Meteora Liquidity", extra: { protocol: "Meteora", pool: "FEE–SOL DLMM" } } },
      { label: "Community", pct: 15, recipientId: r.comm, dest: { type: "community_vault", label: "Community Vault" } },
    ],
  });
  wf.publishedAt = Date.now() - 6 * 86_400_000;
  return wf;
}

export interface TemplateDef {
  id: string;
  name: string;
  description: string;
  tags: string[];
  allocation: { label: string; pct: number }[];
  build: (r: RecipientIds, name?: string) => Workflow;
}

export const TEMPLATES: TemplateDef[] = [
  {
    id: "basic",
    name: "Basic revenue split",
    description: "A simple three-way split between development, treasury and community.",
    tags: ["Starter", "3 outputs"],
    allocation: [
      { label: "Development", pct: 50 },
      { label: "Treasury", pct: 30 },
      { label: "Community", pct: 20 },
    ],
    build: (r, name) =>
      buildSplitFlow({
        name: name ?? "Basic Revenue Split",
        branches: [
          { label: "Development", pct: 50, recipientId: r.dev, dest: { type: "wallet", label: "Development Wallet" } },
          { label: "Treasury", pct: 30, recipientId: r.treasury, dest: { type: "squads", label: "Treasury Multisig" } },
          { label: "Community", pct: 20, recipientId: r.comm, dest: { type: "community_vault", label: "Community Vault" } },
        ],
      }),
  },
  {
    id: "fee-strategy",
    name: "$FEE creator fee flow",
    description:
      "Simulate how $FEE creator fees fund token burns, a USDC treasury, and deeper PumpSwap liquidity.",
    tags: ["Pump.fun", "PumpSwap"],
    allocation: [
      { label: "Buyback & burn", pct: 20 },
      { label: "USDC treasury", pct: 20 },
      { label: "Liquidity", pct: 60 },
    ],
    build: (r, name) =>
      buildSplitFlow({
        name: name ?? "$FEE Creator Fee Flow",
        sourceLabel: "$FEE Creator Fees",
        branches: [
          {
            label: "Buyback & burn",
            pct: 20,
            via: { type: "swap", label: "Buy $FEE", extra: { toToken: "FEE" } },
            dest: { type: "burn", label: "Burn Bought $FEE" },
          },
          {
            label: "USDC treasury",
            pct: 20,
            recipientId: r.treasury,
            via: {
              type: "swap",
              label: "Convert Fees to USDC",
              extra: { toToken: "USDC" },
            },
            dest: {
              type: "squads",
              label: "USDC Treasury",
              extra: { token: "USDC" },
            },
          },
          {
            label: "Liquidity",
            pct: 60,
            recipientId: r.liq,
            dest: {
              type: "add_liquidity",
              label: "Deepen PumpSwap Pool",
              extra: { protocol: "PumpSwap", pool: "$FEE canonical pool" },
            },
          },
        ],
      }),
  },
  {
    id: "dev-first",
    name: "Development-first treasury",
    description: "Prioritise shipping. Treasury allocation is converted to USDC for stable runway.",
    tags: ["Builders", "USDC runway"],
    allocation: [
      { label: "Development", pct: 60 },
      { label: "Treasury", pct: 25 },
      { label: "Community", pct: 15 },
    ],
    build: (r, name) =>
      buildSplitFlow({
        name: name ?? "Development-first Treasury",
        branches: [
          { label: "Development", pct: 60, recipientId: r.dev, dest: { type: "wallet", label: "Development Wallet" } },
          { label: "Treasury", pct: 25, recipientId: r.treasury, via: { type: "swap", label: "Swap SOL → USDC" }, dest: { type: "squads", label: "Treasury Multisig", extra: { token: "USDC" } } },
          { label: "Community", pct: 15, recipientId: r.comm, dest: { type: "community_vault", label: "Community Vault" } },
        ],
      }),
  },
  {
    id: "liquidity",
    name: "Liquidity funding",
    description: "Deepen your pool automatically with half of every fee claim.",
    tags: ["Meteora", "Market depth"],
    allocation: [
      { label: "Liquidity", pct: 50 },
      { label: "Development", pct: 30 },
      { label: "Treasury", pct: 20 },
    ],
    build: (r, name) =>
      buildSplitFlow({
        name: name ?? "Liquidity Funding",
        branches: [
          { label: "Liquidity", pct: 50, recipientId: r.liq, dest: { type: "add_liquidity", label: "Meteora Liquidity" } },
          { label: "Development", pct: 30, recipientId: r.dev, dest: { type: "wallet", label: "Development Wallet" } },
          { label: "Treasury", pct: 20, recipientId: r.treasury, dest: { type: "squads", label: "Treasury Multisig" } },
        ],
      }),
  },
  {
    id: "community",
    name: "Community incentives",
    description: "Stream rewards to contributors and fund an open bounty pool.",
    tags: ["Streamflow", "Bounties"],
    allocation: [
      { label: "Community", pct: 40 },
      { label: "Bounties", pct: 30 },
      { label: "Development", pct: 30 },
    ],
    build: (r, name) =>
      buildSplitFlow({
        name: name ?? "Community Incentives",
        branches: [
          { label: "Community", pct: 40, recipientId: r.comm, via: { type: "stream", label: "Stream 30 days" }, dest: { type: "community_vault", label: "Community Vault" } },
          { label: "Bounties", pct: 30, dest: { type: "bounty" as ModuleType, label: "Bounty Pool" } },
          { label: "Development", pct: 30, recipientId: r.dev, dest: { type: "wallet", label: "Development Wallet" } },
        ],
      }),
  },
  {
    id: "buyback",
    name: "Buyback & burn",
    description: "Reduce supply with a fixed share of revenue, while funding the team.",
    tags: ["Deflationary", "Jupiter"],
    allocation: [
      { label: "Buyback", pct: 30 },
      { label: "Development", pct: 40 },
      { label: "Treasury", pct: 30 },
    ],
    build: (r, name) =>
      buildSplitFlow({
        name: name ?? "Buyback & Burn",
        branches: [
          { label: "Buyback", pct: 30, via: { type: "swap", label: "Swap SOL → FEE", extra: { toToken: "FEE" } }, dest: { type: "burn" as ModuleType, label: "Burn $FEE" } },
          { label: "Development", pct: 40, recipientId: r.dev, dest: { type: "wallet", label: "Development Wallet" } },
          { label: "Treasury", pct: 30, recipientId: r.treasury, dest: { type: "squads", label: "Treasury Multisig" } },
        ],
      }),
  },
  {
    id: "guardrail",
    name: "Treasury guardrail",
    description: "Route more revenue to treasury whenever reserves fall below 100 SOL.",
    tags: ["Conditional", "Risk"],
    allocation: [
      { label: "Treasury", pct: 60 },
      { label: "Remainder", pct: 40 },
    ],
    build: (r, name) => {
      const p = uid("g").slice(-5);
      const nodes = [
        node(`${p}_src`, "creator_fees", "Creator Fees", 0, 0),
        node(`${p}_vault`, "vault", "feeOS Vault", 290, -10),
        node(`${p}_cond`, "conditional", "Treasury Guardrail", 570, 0),
        node(`${p}_tre`, "squads", "Treasury Multisig", 880, -110, { recipientId: r.treasury }),
        node(`${p}_split`, "split", "Remainder Split", 880, 90, {
          outputs: [
            { id: `${p}_o0`, label: "Development", pct: 70, recipientId: r.dev },
            { id: `${p}_o1`, label: "Community", pct: 30, recipientId: r.comm },
          ],
        }),
        node(`${p}_dev`, "wallet", "Development Wallet", 1190, 20, { recipientId: r.dev }),
        node(`${p}_com`, "community_vault", "Community Vault", 1190, 170, { recipientId: r.comm }),
      ];
      const edges = [
        edge(`${p}_src`, `${p}_vault`),
        edge(`${p}_vault`, `${p}_cond`),
        edge(`${p}_cond`, `${p}_tre`, "then"),
        edge(`${p}_cond`, `${p}_split`, "else"),
        edge(`${p}_split`, `${p}_dev`, `${p}_o0`),
        edge(`${p}_split`, `${p}_com`, `${p}_o1`),
      ];
      const now = Date.now();
      return { id: uid("wf"), name: name ?? "Treasury Guardrail", status: "draft", nodes, edges, updatedAt: now, savedAt: now, version: 1 };
    },
  },
  {
    id: "custom",
    name: "Custom workflow",
    description: "Start from a source and a vault. Build everything else yourself.",
    tags: ["Blank"],
    allocation: [],
    build: (_r, name) => {
      const p = uid("c").slice(-5);
      const now = Date.now();
      return {
        id: uid("wf"),
        name: name ?? "Untitled Workflow",
        status: "draft",
        nodes: [node(`${p}_src`, "creator_fees", "Creator Fees", 0, 0), node(`${p}_vault`, "vault", "feeOS Vault", 290, -10)],
        edges: [edge(`${p}_src`, `${p}_vault`)],
        updatedAt: now,
        savedAt: now,
        version: 1,
      };
    },
  },
];
