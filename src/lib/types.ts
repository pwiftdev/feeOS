export type Token = "SOL" | "USDC" | "FEE";

export type RecipientCategory = "development" | "treasury" | "liquidity" | "community" | "marketing" | "custom";

export interface Recipient {
  id: string;
  name: string;
  address: string;
  category: RecipientCategory;
  kind: "wallet" | "multisig" | "vault" | "protocol";
  verified: boolean;
  totalReceived: number; // SOL-equivalent
  note?: string;
  createdAt: number;
}

export interface Vault {
  id: string;
  name: string;
  token: Token;
  balance: number;
  reserved: number;
  pending: number;
  address: string;
  owner: string; // label
  ownerKind: "wallet" | "multisig";
  automation: "active" | "paused" | "none";
  workflowId?: string;
  role: "revenue" | "development" | "community" | "liquidity" | "custom";
  createdAt: number;
}

export type TxType =
  | "fee_deposit"
  | "manual_deposit"
  | "distribution"
  | "swap"
  | "withdrawal"
  | "liquidity"
  | "stream";

export type TxStatus = "confirmed" | "pending" | "failed";

export interface Transaction {
  id: string;
  signature: string;
  type: TxType;
  label: string;
  counterparty: string; // recipient or source name
  counterpartyAddress?: string;
  amount: number; // signed, token units
  token: Token;
  time: number;
  status: TxStatus;
  vaultId?: string;
  workflowId?: string;
  fee: number; // SOL network fee
}

export type ModuleType =
  // sources
  | "creator_fees"
  | "manual_deposit"
  | "protocol_revenue"
  | "lp_fees"
  // vault
  | "vault"
  // logic
  | "split"
  | "conditional"
  | "threshold"
  | "schedule"
  | "spending_limit"
  // actions
  | "transfer"
  | "swap"
  | "add_liquidity"
  | "fund_treasury"
  | "stream"
  | "bounty"
  | "burn"
  | "multisig_send"
  // destinations
  | "wallet"
  | "squads"
  | "treasury_vault"
  | "community_vault"
  | "external_protocol";

export type ModuleCategory = "source" | "vault" | "logic" | "action" | "destination";

export interface SplitOutput {
  id: string;
  label: string;
  pct: number;
  recipientId?: string;
}

export interface FlowNodeData extends Record<string, unknown> {
  moduleType: ModuleType;
  label: string;
  enabled: boolean;
  // split
  outputs?: SplitOutput[];
  // destination / transfer
  recipientId?: string;
  address?: string;
  token?: Token;
  amountMode?: "all" | "fixed" | "percent";
  amountValue?: number;
  frequency?: "instant" | "hourly" | "daily" | "weekly";
  minThreshold?: number;
  // swap
  fromToken?: Token;
  toToken?: Token;
  slippage?: number;
  // conditional
  condMetric?: "treasury_balance" | "vault_balance" | "incoming_amount" | "sol_price";
  condOp?: "lt" | "gt";
  condValue?: number;
  thenPct?: number;
  elsePct?: number;
  condTargetLabel?: string;
  // threshold / limit
  threshold?: number;
  limit?: number;
  limitPeriod?: "day" | "week" | "month";
  // schedule
  cron?: "hourly" | "daily" | "weekly" | "monthly";
  // liquidity
  pool?: string;
  // stream
  streamDays?: number;
  // protocol
  protocol?: string;
  // source
  sourcePlatform?: string;
}

export interface StoredNode {
  id: string;
  type: string;
  position: { x: number; y: number };
  data: FlowNodeData;
}

export interface StoredEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
}

export interface Workflow {
  id: string;
  name: string;
  status: "draft" | "active";
  nodes: StoredNode[];
  edges: StoredEdge[];
  updatedAt: number;
  publishedAt?: number;
  savedAt?: number;
  version: number;
}

export interface Automation {
  id: string;
  name: string;
  workflowId: string;
  trigger: "on_deposit" | "schedule" | "threshold";
  schedule?: "hourly" | "daily" | "weekly";
  threshold?: number;
  enabled: boolean;
  lastRun?: number;
  runs: number;
  successRate: number;
}

export interface Commitment {
  id: string;
  label: string;
  recipientId: string;
  pct: number;
  durationDays: number;
  startDate: number;
  status: "locked" | "scheduled";
  vaultId: string;
  createdAt: number;
}

export interface ConfigChange {
  id: string;
  time: number;
  title: string;
  detail: string;
  kind: "publish" | "commitment" | "recipient" | "vault" | "automation";
  signature: string;
}

export interface Notification {
  id: string;
  time: number;
  title: string;
  body: string;
  read: boolean;
  kind: "success" | "info" | "warning";
}

export interface Project {
  id: string;
  name: string;
  ticker: string;
  slug: string;
  mint: string;
  website: string;
  x: string;
  hue: number; // avatar color
  createdAt: number;
  isPublic: boolean;
}

export interface ProjectData {
  totalRevenue: number;
  totalDistributed: number;
  executions: number;
  baselineRevenue: number;
  seed: number;
  vaults: Vault[];
  recipients: Recipient[];
  transactions: Transaction[];
  workflows: Workflow[];
  automations: Automation[];
  commitments: Commitment[];
  history: ConfigChange[];
  integrations: Record<string, "connected" | "available" | "planned">;
}
