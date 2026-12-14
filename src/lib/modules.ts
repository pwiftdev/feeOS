import {
  Coins,
  HandCoins,
  Landmark,
  Droplets,
  Split,
  GitBranch,
  Gauge,
  Clock,
  ShieldCheck,
  Send,
  ArrowLeftRight,
  WavesHorizontal,
  Building,
  Flame,
  Users,
  Vault,
  Wallet,
  Globe,
  Trophy,
  Layers,
  type LucideIcon,
} from "lucide-react";
import type { FlowNodeData, ModuleCategory, ModuleType } from "./types";
import { fmt } from "./format";

export interface ModuleDef {
  type: ModuleType;
  category: ModuleCategory;
  name: string;
  description: string;
  icon: LucideIcon;
  defaults: Partial<FlowNodeData>;
}

export const MODULES: ModuleDef[] = [
  { type: "creator_fees", category: "source", name: "Creator fees", description: "Trading fees earned by your token", icon: Coins, defaults: { sourcePlatform: "Pump.fun", token: "SOL" } },
  { type: "manual_deposit", category: "source", name: "Manual deposit", description: "Funds sent directly to the vault", icon: HandCoins, defaults: { token: "SOL" } },
  { type: "protocol_revenue", category: "source", name: "Protocol revenue", description: "Revenue from your onchain product", icon: Landmark, defaults: { token: "SOL" } },
  { type: "lp_fees", category: "source", name: "LP fees", description: "Fees from owned liquidity positions", icon: Droplets, defaults: { pool: "FEE–SOL DLMM", token: "SOL" } },

  { type: "vault", category: "vault", name: "feeOS Vault", description: "Programmable revenue vault", icon: Vault, defaults: { token: "SOL" } },

  { type: "split", category: "logic", name: "Percentage split", description: "Divide funds across outputs", icon: Split, defaults: {} },
  { type: "conditional", category: "logic", name: "Conditional rule", description: "Route funds by an onchain condition", icon: GitBranch, defaults: { condMetric: "treasury_balance", condOp: "lt", condValue: 100, thenPct: 60, elsePct: 20, condTargetLabel: "Treasury" } },
  { type: "threshold", category: "logic", name: "Balance threshold", description: "Release only above a minimum", icon: Gauge, defaults: { threshold: 5 } },
  { type: "schedule", category: "logic", name: "Time schedule", description: "Batch execution on a cadence", icon: Clock, defaults: { cron: "daily" } },
  { type: "spending_limit", category: "logic", name: "Spending limit", description: "Cap outflow per period", icon: ShieldCheck, defaults: { limit: 50, limitPeriod: "day" } },

  { type: "transfer", category: "action", name: "Transfer", description: "Send tokens to a recipient", icon: Send, defaults: { token: "SOL", amountMode: "all", frequency: "instant", minThreshold: 0.1 } },
  { type: "swap", category: "action", name: "Swap", description: "Convert via Jupiter routing", icon: ArrowLeftRight, defaults: { fromToken: "SOL", toToken: "USDC", slippage: 0.5 } },
  { type: "add_liquidity", category: "action", name: "Add liquidity", description: "Deposit into a liquidity pool", icon: Droplets, defaults: { protocol: "Meteora", pool: "FEE–SOL DLMM" } },
  { type: "fund_treasury", category: "action", name: "Fund treasury", description: "Top up a treasury account", icon: Landmark, defaults: { token: "SOL" } },
  { type: "stream", category: "action", name: "Stream payment", description: "Linear vesting via Streamflow", icon: WavesHorizontal, defaults: { streamDays: 30, token: "SOL" } },
  { type: "bounty", category: "action", name: "Fund bounty", description: "Fund an open bounty pool", icon: Trophy, defaults: { token: "SOL" } },
  { type: "burn", category: "action", name: "Burn tokens", description: "Buy back and burn supply", icon: Flame, defaults: { token: "FEE" } },
  { type: "multisig_send", category: "action", name: "Send to multisig", description: "Propose transfer to a Squads safe", icon: Users, defaults: { token: "SOL" } },

  { type: "wallet", category: "destination", name: "Solana wallet", description: "Any Solana address", icon: Wallet, defaults: { token: "SOL" } },
  { type: "squads", category: "destination", name: "Squads multisig", description: "Multi-signature safe", icon: Users, defaults: { token: "SOL" } },
  { type: "treasury_vault", category: "destination", name: "Treasury vault", description: "Long-term project reserves", icon: Building, defaults: { token: "SOL" } },
  { type: "community_vault", category: "destination", name: "Community vault", description: "Holder & contributor rewards", icon: Layers, defaults: { token: "SOL" } },
  { type: "external_protocol", category: "destination", name: "External protocol", description: "Deposit into a DeFi protocol", icon: Globe, defaults: { protocol: "Kamino", token: "SOL" } },
];

export const MODULE_MAP = Object.fromEntries(MODULES.map((m) => [m.type, m])) as Record<ModuleType, ModuleDef>;

export const CATEGORY_LABEL: Record<ModuleCategory, string> = {
  source: "Sources",
  vault: "Vault",
  logic: "Logic",
  action: "Actions",
  destination: "Destinations",
};

export const CATEGORY_TONE: Record<ModuleCategory, { fg: string; bg: string }> = {
  source: { fg: "#c2410c", bg: "rgba(255,122,26,0.10)" },
  vault: { fg: "#ff571a", bg: "rgba(255,87,26,0.10)" },
  logic: { fg: "#7c5a10", bg: "rgba(255,171,66,0.16)" },
  action: { fg: "#3b6fd8", bg: "rgba(59,111,216,0.10)" },
  destination: { fg: "#169b62", bg: "rgba(22,155,98,0.10)" },
};

const METRIC_LABEL: Record<string, string> = {
  treasury_balance: "Treasury balance",
  vault_balance: "Vault balance",
  incoming_amount: "Incoming amount",
  sol_price: "SOL price",
};
export const metricLabel = (m?: string) => METRIC_LABEL[m ?? ""] ?? "Value";

export function summarize(d: FlowNodeData, recipientName?: (id?: string) => string | undefined): string {
  switch (d.moduleType) {
    case "creator_fees":
      return `${d.sourcePlatform ?? "Launchpad"} · auto-claim`;
    case "manual_deposit":
      return "Any wallet · SOL, USDC";
    case "protocol_revenue":
      return "Program fee account";
    case "lp_fees":
      return `${d.pool ?? "Pool"} · claim daily`;
    case "vault":
      return "Programmable · non-custodial";
    case "split": {
      const o = d.outputs ?? [];
      const total = o.reduce((s, x) => s + x.pct, 0);
      return `${o.length} outputs · ${fmt(total, 0)}% allocated`;
    }
    case "conditional":
      return `IF ${metricLabel(d.condMetric).toLowerCase()} ${d.condOp === "lt" ? "<" : ">"} ${d.condValue}${d.condMetric === "sol_price" ? " USD" : " SOL"}`;
    case "threshold":
      return `Release when ≥ ${fmt(d.threshold ?? 0, 2)} SOL`;
    case "schedule":
      return `Executes ${d.cron ?? "daily"}`;
    case "spending_limit":
      return `Max ${fmt(d.limit ?? 0, 0)} SOL / ${d.limitPeriod ?? "day"}`;
    case "swap":
      return `${d.fromToken ?? "SOL"} → ${d.toToken ?? "USDC"} · ${d.slippage ?? 0.5}% slippage`;
    case "add_liquidity":
      return `${d.protocol ?? "Meteora"} · ${d.pool ?? "Pool"}`;
    case "stream":
      return `Linear over ${d.streamDays ?? 30} days`;
    case "burn":
      return "Buyback & burn $FEE";
    case "external_protocol":
      return `${d.protocol ?? "Protocol"} deposit`;
    case "transfer":
    case "fund_treasury":
    case "bounty":
    case "multisig_send":
    case "wallet":
    case "squads":
    case "treasury_vault":
    case "community_vault": {
      const r = recipientName?.(d.recipientId);
      return r ? `${r} · ${d.token ?? "SOL"}` : d.address ? `${d.address.slice(0, 4)}…${d.address.slice(-4)} · ${d.token ?? "SOL"}` : "No recipient set";
    }
    default:
      return "";
  }
}

export function needsRecipient(t: ModuleType) {
  return ["transfer", "fund_treasury", "bounty", "multisig_send", "wallet", "squads", "treasury_vault", "community_vault"].includes(t);
}
