"use client";

import { useState } from "react";
import Link from "next/link";
import { BookOpen, Vault, Workflow, Lock, Play, Globe, ShieldCheck, Zap, ArrowRight } from "lucide-react";
import { PageHeader } from "@/components/ui";
import { cn } from "@/lib/format";

const SECTIONS = [
  { id: "concepts", icon: <BookOpen />, title: "Core concepts", body: [
    "feeOS sits between where your token earns revenue and where that revenue should go. Revenue sources deposit into a programmable vault; workflows decide what happens next.",
    "Everything is visual: sources, logic, actions and destinations are modules you connect on a canvas. Published workflows are the single source of truth for your vault.",
  ], link: { href: "/flow-studio", label: "Open Flow Studio" } },
  { id: "vaults", icon: <Vault />, title: "Vaults", body: [
    "A vault is a program-derived account that only your published workflows can move funds from. Balances are split into available, reserved (scheduled streams and payouts) and pending (awaiting the next execution).",
    "Deposits into the main revenue vault count as creator revenue. You can create additional vaults for development, community or liquidity reserves.",
  ], link: { href: "/vaults", label: "Manage vaults" } },
  { id: "flows", icon: <Workflow />, title: "Building workflows", body: [
    "Drag modules from the library or double-click them to add. Connect an output handle to an input handle to route funds. Percentage splits must total exactly 100% before you can publish.",
    "Shortcuts: ⌘Z undo, ⇧⌘Z redo, ⌘S save draft, Delete removes the selection, Shift-drag selects multiple modules. Hover a module to highlight its full path.",
  ], link: { href: "/templates", label: "Browse templates" } },
  { id: "simulate", icon: <Play />, title: "Simulation", body: [
    "Simulate runs your workflow against a hypothetical amount and animates funds through each module in order. Results include conversions, estimated network fees, held funds and projected balances.",
    "When the workflow is published and linked to the main vault, you can execute the simulated result on the demo ledger to update balances across feeOS.",
  ] },
  { id: "automations", icon: <Zap />, title: "Automations", body: [
    "Automations decide when a workflow executes: on every deposit above a minimum, on a schedule, or when a balance crosses a threshold.",
  ], link: { href: "/automations", label: "Configure automations" } },
  { id: "commitments", icon: <Lock />, title: "Revenue commitments", body: [
    "A commitment publicly locks one allocation (for example, 40% to development) for a fixed period. While active, Flow Studio locks that output and rejects any publish that changes it.",
    "Commitments only apply to revenue received by the configured vault. Funds that never reach the vault are not covered.",
  ], link: { href: "/commitments", label: "Create a commitment" } },
  { id: "public", icon: <Globe />, title: "Public transparency", body: [
    "Every project gets a shareable page with revenue, distributions, active rules, commitments and the full configuration history. Holders do not need a wallet to view it.",
  ], link: { href: "/explorer", label: "Visit the explorer" } },
  { id: "security", icon: <ShieldCheck />, title: "Security & this demo", body: [
    "feeOS never requests private keys or seed phrases. In this prototype, wallet connections, signatures and transactions are simulated locally and stored in your browser.",
    "Integrations shown are illustrative and do not represent partnerships or live connections.",
  ] },
];

export default function DocsPage() {
  const [active, setActive] = useState(SECTIONS[0].id);
  return (
    <div>
      <PageHeader title="Documentation" subtitle="How feeOS turns creator fees into programmable, verifiable revenue." />
      <div className="grid grid-cols-1 lg:grid-cols-[220px_1fr] gap-8">
        <nav className="hidden lg:block sticky top-24 self-start space-y-0.5">
          {SECTIONS.map((s) => (
            <a key={s.id} href={`#${s.id}`} onClick={() => setActive(s.id)} className={cn("flex items-center gap-2.5 h-9 px-2.5 rounded-[10px] text-[13px] transition-colors [&>svg]:size-4", active === s.id ? "bg-orange-soft text-orange-deep dark:text-orange-bright font-medium" : "text-fg-2 hover:bg-hover")}>
              {s.icon}
              {s.title}
            </a>
          ))}
        </nav>
        <div className="space-y-4 max-w-[760px]">
          {SECTIONS.map((s) => (
            <section key={s.id} id={s.id} className="card p-6 scroll-mt-24">
              <div className="flex items-center gap-3">
                <span className="icon-glass size-9 rounded-[11px] flex items-center justify-center text-orange [&>svg]:size-4">{s.icon}</span>
                <h2 className="text-[17px] font-semibold tracking-[-0.02em]">{s.title}</h2>
              </div>
              <div className="mt-3 space-y-2.5 text-[13.5px] leading-relaxed text-fg-2">
                {s.body.map((p) => (
                  <p key={p}>{p}</p>
                ))}
              </div>
              {s.link && (
                <Link href={s.link.href} className="mt-4 inline-flex items-center gap-1.5 text-[13px] font-medium text-orange hover:gap-2 transition-all">
                  {s.link.label} <ArrowRight className="size-3.5" />
                </Link>
              )}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
