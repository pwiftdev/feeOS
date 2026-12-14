"use client";

import { Code, Building, Droplets, Layers, Megaphone, Wallet, Users, Globe } from "lucide-react";
import type { ProjectData, Recipient, RecipientCategory } from "@/lib/types";
import type { FlowOutput } from "./DistributionFlow";
import { commitmentRemaining } from "@/store/useApp";

export const CATEGORY_ICON: Record<RecipientCategory, React.ReactNode> = {
  development: <Code />,
  treasury: <Building />,
  liquidity: <Droplets />,
  community: <Layers />,
  marketing: <Megaphone />,
  custom: <Wallet />,
};

export const KIND_ICON: Record<Recipient["kind"], React.ReactNode> = {
  wallet: <Wallet />,
  multisig: <Users />,
  vault: <Layers />,
  protocol: <Globe />,
};

export function mainWorkflow(d: ProjectData) {
  return d.workflows.find((w) => w.id === "wf_main") ?? d.workflows[0];
}

export function mainSplit(d: ProjectData) {
  const wf = mainWorkflow(d);
  return wf?.nodes.find((n) => n.data.moduleType === "split");
}

export function distributionOutputs(d: ProjectData): FlowOutput[] {
  const split = mainSplit(d);
  const outs = split?.data.outputs ?? [];
  return outs.map((o) => {
    const r = d.recipients.find((x) => x.id === o.recipientId);
    const locked = d.commitments.some((c) => c.recipientId === o.recipientId && commitmentRemaining(c).active);
    return {
      id: o.id,
      label: o.label,
      pct: o.pct,
      amount: r?.totalReceived ?? 0,
      token: "SOL",
      verified: r?.verified ?? false,
      icon: r ? CATEGORY_ICON[r.category] : <Wallet />,
      locked,
    };
  });
}
