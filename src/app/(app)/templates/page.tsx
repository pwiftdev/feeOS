"use client";

import { useRouter } from "next/navigation";
import { ArrowRight, LayoutTemplate } from "lucide-react";
import { Badge, Button, PageHeader } from "@/components/ui";
import { TEMPLATES } from "@/lib/templates";
import { useApp } from "@/store/useApp";
import { toast } from "@/store/useToast";

const COLORS = ["#ff571a", "#ffab42", "#d93a0a", "#670f26"];

function MiniFlow({ allocation }: { allocation: { label: string; pct: number }[] }) {
  const n = Math.max(1, allocation.length);
  const h = 96;
  return (
    <svg viewBox={`0 0 260 ${h}`} className="w-full h-[96px]">
      <rect x={6} y={h / 2 - 11} width={40} height={22} rx={7} fill="var(--surface)" stroke="var(--line-strong)" />
      <rect x={76} y={h / 2 - 13} width={44} height={26} rx={8} fill="url(#mfg)" />
      <defs>
        <linearGradient id="mfg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#ffab42" />
          <stop offset="100%" stopColor="#d93a0a" />
        </linearGradient>
      </defs>
      <path d={`M46 ${h / 2} L76 ${h / 2}`} stroke="#ff571a" strokeOpacity={0.6} strokeWidth={1.5} />
      {allocation.length === 0 && <text x={150} y={h / 2 + 4} fontSize={11} fill="var(--faint)">Blank canvas</text>}
      {allocation.map((a, i) => {
        const y = 12 + (i * (h - 24)) / Math.max(1, n - 1 || 1) + (n === 1 ? (h - 24) / 2 : 0);
        return (
          <g key={a.label}>
            <path d={`M120 ${h / 2} C 160 ${h / 2}, 160 ${y}, 196 ${y}`} fill="none" stroke={COLORS[i % 4]} strokeWidth={1 + a.pct / 25} strokeOpacity={0.8} />
            <rect x={196} y={y - 9} width={58} height={18} rx={6} fill="var(--surface)" stroke="var(--line)" />
            <text x={203} y={y + 4} fontSize={9.5} fill="var(--fg-2)" fontFamily="var(--font-geist-mono)">{a.pct}%</text>
          </g>
        );
      })}
    </svg>
  );
}

export default function TemplatesPage() {
  const router = useRouter();
  const createWorkflow = useApp((s) => s.createWorkflow);
  return (
    <div>
      <PageHeader title="Templates" subtitle="Proven revenue configurations. Start from one and adapt it in Flow Studio." />
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {TEMPLATES.map((t) => (
          <div key={t.id} className="card overflow-hidden flex flex-col group hover:shadow-md transition-shadow">
            <div className="bg-surface-2 border-b border-line px-4 py-3" style={{ backgroundImage: "radial-gradient(var(--grid-dot) 1px, transparent 1px)", backgroundSize: "14px 14px" }}>
              <MiniFlow allocation={t.allocation} />
            </div>
            <div className="p-4 flex-1 flex flex-col">
              <div className="flex items-center gap-1.5 flex-wrap">
                {t.tags.map((x) => (
                  <Badge key={x}>{x}</Badge>
                ))}
              </div>
              <div className="mt-2.5 text-[15px] font-semibold tracking-[-0.02em]">{t.name}</div>
              <p className="text-[12.5px] text-muted mt-1 leading-relaxed flex-1">{t.description}</p>
              {t.allocation.length > 0 && (
                <div className="mt-3 flex h-1.5 rounded-full overflow-hidden bg-sunken">
                  {t.allocation.map((a, i) => (
                    <span key={a.label} style={{ width: `${a.pct}%`, background: COLORS[i % 4] }} />
                  ))}
                </div>
              )}
              <div className="mt-1.5 flex flex-wrap gap-x-3 text-[11.5px] text-muted">
                {t.allocation.map((a) => (
                  <span key={a.label}>
                    {a.label} <span className="mono text-fg-2">{a.pct}%</span>
                  </span>
                ))}
              </div>
              <Button
                className="mt-4 w-full justify-center"
                variant="secondary"
                onClick={() => {
                  const wf = createWorkflow(t.id);
                  toast.success("Template added", `${wf.name} created as a draft.`);
                  router.push(`/flow-studio?wf=${wf.id}`);
                }}
              >
                Use template <ArrowRight className="size-3.5" />
              </Button>
            </div>
          </div>
        ))}
      </div>
      <p className="text-[12px] text-faint mt-4 flex items-center gap-1.5"><LayoutTemplate className="size-3.5" /> Templates create a draft workflow; nothing is published until you choose to.</p>
    </div>
  );
}
