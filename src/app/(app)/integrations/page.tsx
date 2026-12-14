"use client";

import { CircleCheck, Info, Plug, Clock } from "lucide-react";
import { Badge, Button, PageHeader } from "@/components/ui";
import { INTEGRATIONS } from "@/lib/mock";
import { useApp, useProject } from "@/store/useApp";
import { cn } from "@/lib/format";
import { toast } from "@/store/useToast";

const GROUPS = ["Revenue sources", "DeFi protocols", "Treasury management", "Notifications"] as const;

export default function IntegrationsPage() {
  const { data } = useProject();
  const setIntegration = useApp((s) => s.setIntegration);
  const connected = Object.values(data.integrations).filter((s) => s === "connected").length;
  return (
    <div>
      <PageHeader title="Integrations" subtitle={`Connect revenue sources, DeFi protocols and alerts. ${connected} demo connections active.`} />
      <div className="flex gap-3 rounded-[16px] border border-line bg-surface px-4 py-3 mb-6 text-[12.5px] text-muted">
        <Info className="size-4 text-faint mt-0.5 shrink-0" />
        <span>Integrations in this prototype are simulated. Names refer to third-party protocols for illustration only and do not imply partnerships or live connections.</span>
      </div>
      {GROUPS.map((g) => (
        <section key={g} className="mb-8">
          <h2 className="text-[12px] font-semibold uppercase tracking-[0.08em] text-faint mb-3">{g}</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
            {INTEGRATIONS.filter((i) => i.group === g).map((i) => {
              const status = data.integrations[i.key] ?? "available";
              return (
                <div key={i.key} className="card p-4 flex flex-col group hover:shadow-sm transition-shadow">
                  <div className="flex items-start gap-3">
                    <span
                      className="size-11 rounded-[13px] flex items-center justify-center text-white text-[17px] font-semibold shrink-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_4px_12px_-4px_rgba(0,0,0,0.25)]"
                      style={{ background: `linear-gradient(150deg, ${i.color}dd, ${i.color})` }}
                    >
                      {i.mono}
                    </span>
                    <div className="flex-1 min-w-0">
                      <div className="text-[14.5px] font-semibold tracking-[-0.01em]">{i.name}</div>
                      <div className="text-[12.5px] text-muted mt-0.5 leading-snug">{i.description}</div>
                    </div>
                  </div>
                  <div className="mt-4 flex items-center justify-between">
                    {status === "connected" ? (
                      <Badge tone="pos"><CircleCheck className="size-3" /> Demo connected</Badge>
                    ) : status === "available" ? (
                      <Badge tone="info"><Plug className="size-3" /> Available in demo</Badge>
                    ) : (
                      <Badge><Clock className="size-3" /> Planned</Badge>
                    )}
                    {status === "connected" ? (
                      <Button size="sm" variant="ghost" onClick={() => { setIntegration(i.key, "available"); toast.info(`${i.name} disconnected`, "Demo connection removed."); }}>Disconnect</Button>
                    ) : status === "available" ? (
                      <Button size="sm" onClick={() => { setIntegration(i.key, "connected"); toast.success(`${i.name} connected`, "Simulated connection — no credentials were shared."); }}>Connect</Button>
                    ) : (
                      <Button size="sm" variant="ghost" onClick={() => toast.info("Noted", `We'll surface ${i.name} here when it's available.`)}>Notify me</Button>
                    )}
                  </div>
                  <div className={cn("h-0")} />
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
