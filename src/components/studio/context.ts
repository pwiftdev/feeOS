"use client";

import { createContext, useContext } from "react";
import type { Edge, Node } from "@xyflow/react";
import type { CoinInfo, LegType } from "@/lib/api";
import type { DraftLeg } from "@/components/feeos/useFlowDraft";

export type NodeKind = "source" | "split" | "leg" | "keep";

export interface StudioNodeData extends Record<string, unknown> {
  kind: NodeKind;
  legId?: string;
}
export type SNode = Node<StudioNodeData>;
export type SEdge = Edge<{ label?: string }>;

export interface PreviewRow {
  lamports: bigint;
  skipped: boolean;
  reason?: "minimum" | "graduation";
}

export interface SimView {
  running: boolean;
  stage: number; // 0 source, 1 split, 2 legs, 3 done
  lamports: bigint;
}

export interface StudioUI {
  coin: CoinInfo | null;
  wallet: string | null;
  legs: DraftLeg[];
  legColor: (id: string) => string;
  preview: Record<string, PreviewRow>;
  keep: { bps: number; lamports: bigint };
  claim: bigint | null;
  issueIds: Set<string>;
  coinIssue: boolean;
  hoverIds: Set<string> | null;
  sim: SimView | null;
  savedVersion: number | null;
  totalBps: number;
  remove: (legId: string) => void;
  duplicate: (legId: string) => void;
  canDuplicate: (type: LegType) => boolean;
  select: (nodeId: string) => void;
}

export const StudioCtx = createContext<StudioUI | null>(null);
export const useStudio = () => {
  const v = useContext(StudioCtx);
  if (!v) throw new Error("StudioCtx missing");
  return v;
};

export const LEG_COLORS = ["#ff571a", "#ffab42", "#d93a0a", "#3b6fd8", "#169b62", "#b3261e", "#8a4b2a", "#670f26"];

export const KIND_TONE = {
  source: { fg: "#c2410c", bg: "rgba(255,122,26,0.10)" },
  logic: { fg: "#7c5a10", bg: "rgba(255,171,66,0.16)" },
  action: { fg: "#3b6fd8", bg: "rgba(59,111,216,0.10)" },
  destination: { fg: "#169b62", bg: "rgba(22,155,98,0.10)" },
} as const;

export const LEG_CATEGORY: Record<LegType, keyof typeof KIND_TONE> = {
  wallet: "destination",
  usdc: "action",
  buyback_burn: "action",
  liquidity: "action",
  holder_rewards: "action",
};
