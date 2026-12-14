"use client";

import { createContext, useContext } from "react";
import type { Node, Edge } from "@xyflow/react";
import type { FlowNodeData } from "@/lib/types";

export type FNode = Node<FlowNodeData>;
export type FEdge = Edge<{ label?: string; active?: boolean }>;

export interface SimView {
  running: boolean;
  activeNodes: Set<string>;
  doneNodes: Set<string>;
  flowingEdges: Set<string>;
  doneEdges: Set<string>;
  nodeAmount: Record<string, { amount: number; token: string }>;
  edgeAmount: Record<string, { amount: number; token: string }>;
}

export interface FlowUI {
  recipientName: (id?: string) => string | undefined;
  vaultBalance: number;
  hoverNodes: Set<string> | null;
  hoverEdges: Set<string> | null;
  edgeLabels: Record<string, string>;
  activeEdges: Set<string>;
  lockedRecipients: Set<string>;
  issueNodes: Set<string>;
  sim: SimView | null;
  toggleEnabled: (id: string) => void;
  duplicate: (id: string) => void;
  remove: (id: string) => void;
  removeEdge: (id: string) => void;
  select: (id: string) => void;
}

export const FlowUICtx = createContext<FlowUI | null>(null);
export const useFlowUI = () => {
  const v = useContext(FlowUICtx);
  if (!v) throw new Error("FlowUICtx missing");
  return v;
};
