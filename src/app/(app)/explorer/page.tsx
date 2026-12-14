"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Search, Globe, Info } from "lucide-react";
import { Input, PageHeader, TokenAvatar, Badge } from "@/components/ui";
import { useApp } from "@/store/useApp";
import { fmt, usd, SOL_PRICE } from "@/lib/format";
import { mainSplit } from "@/components/derive";

export default function ExplorerPage() {
  const projects = useApp((s) => s.projects);
  const allData = useApp((s) => s.data);
  const active = useApp((s) => s.activeProjectId);
  const [q, setQ] = useState("");
  const list = projects.filter((p) => p.isPublic && (p.name + p.ticker).toLowerCase().includes(q.toLowerCase()));
  return (
    <div>
      <PageHeader
        title="Public Explorer"
        subtitle="Transparency pages for projects that manage revenue with feeOS. No wallet required."
        actions={<Input prefix={<Search className="size-4" />} placeholder="Search projects" value={q} onChange={(e) => setQ(e.target.value)} className="w-[260px]" />}
      />
      <div className="flex gap-3 rounded-[16px] border border-line bg-surface px-4 py-3 mb-5 text-[12.5px] text-muted">
        <Info className="size-4 text-faint mt-0.5 shrink-0" />
        All projects and figures in the demo environment are simulated and not verified mainnet activity.
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {list.map((p) => {
          const d = allData[p.id];
          const split = mainSplit(d);
          return (
            <Link key={p.id} href={`/project/${p.slug}`} className="card p-5 group hover:shadow-md hover:border-line-strong transition-all">
              <div className="flex items-start gap-3">
                <TokenAvatar name={p.name} hue={p.hue} size={42} isFeeOS={p.id === "p_feeos"} />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[15px] font-semibold tracking-[-0.02em]">{p.name}</span>
                    {p.id === active && <Badge tone="orange">Your project</Badge>}
                  </div>
                  <div className="mono text-[12px] text-muted">${p.ticker} · /project/{p.slug}</div>
                </div>
                <ArrowUpRight className="size-4 text-faint group-hover:text-orange transition-colors" />
              </div>
              <div className="mt-4 grid grid-cols-2 gap-3 text-[12px]">
                <div>
                  <div className="text-muted">Revenue received</div>
                  <div className="mono text-[15px] font-semibold mt-0.5">{fmt(d.totalRevenue)} SOL</div>
                  <div className="mono text-faint">{usd(d.totalRevenue * SOL_PRICE, 0)}</div>
                </div>
                <div>
                  <div className="text-muted">Distributed</div>
                  <div className="mono text-[15px] font-semibold mt-0.5">{fmt(d.totalDistributed)} SOL</div>
                  <div className="text-faint">{d.commitments.length} commitments</div>
                </div>
              </div>
              {split?.data.outputs && (
                <div className="mt-4 flex h-1.5 rounded-full overflow-hidden bg-sunken">
                  {split.data.outputs.map((o, i) => (
                    <span key={o.id} style={{ width: `${o.pct}%`, background: ["#ff571a", "#ffab42", "#d93a0a", "#670f26", "#ff7a1a"][i % 5] }} />
                  ))}
                </div>
              )}
            </Link>
          );
        })}
      </div>
      {list.length === 0 && <div className="text-center text-[13px] text-muted py-16 flex flex-col items-center gap-2"><Globe className="size-5" /> No public projects match “{q}”.</div>}
    </div>
  );
}
