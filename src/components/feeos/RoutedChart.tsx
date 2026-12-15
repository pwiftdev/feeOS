"use client";

import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip as RTooltip, XAxis, YAxis } from "recharts";
import { Skeleton, useMounted } from "@/components/ui";
import { fmt } from "@/lib/format";

// Cumulative SOL claimed and routed by confirmed runs.
export function RoutedChart({ series }: { series: { t: number; v: number }[] }) {
  const ready = useMounted(200);
  if (!ready) return <div className="h-full px-6 pb-8 flex items-end"><Skeleton className="h-2/3 w-full" /></div>;
  if (!series.length)
    return (
      <div className="relative h-full flex items-center justify-center">
        <svg className="absolute inset-x-6 bottom-10 h-24 w-[calc(100%-48px)]" viewBox="0 0 400 100" preserveAspectRatio="none" aria-hidden>
          <path d="M0 92 C 80 90, 140 70, 200 60 S 320 20, 400 12" fill="none" stroke="var(--line-strong)" strokeWidth="2" strokeDasharray="5 6" vectorEffect="non-scaling-stroke" />
        </svg>
        <p className="relative text-[13px] text-muted bg-surface/80 px-3 py-1.5 rounded-full border border-line">Your routed fees chart starts with your first run</p>
      </div>
    );
  const first = series[0].t;
  const last = series[series.length - 1];
  const now = Date.now();
  const lead = Math.max(3_600_000, (now - first) * 0.08);
  const data = [{ t: first - lead, v: 0 }, ...series, { t: Math.max(now, last.t + lead), v: last.v }];
  const span = data[data.length - 1].t - data[0].t;
  const tick = (t: number) => {
    const d = new Date(t);
    return span < 2 * 86_400_000 ? d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  };
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={data} margin={{ top: 10, right: 24, left: 16, bottom: 4 }}>
        <defs>
          <linearGradient id="routedFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#ff571a" stopOpacity={0.22} />
            <stop offset="70%" stopColor="#ff7a1a" stopOpacity={0.04} />
            <stop offset="100%" stopColor="#ff7a1a" stopOpacity={0} />
          </linearGradient>
          <linearGradient id="routedStroke" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#ffab42" />
            <stop offset="45%" stopColor="#ff7a1a" />
            <stop offset="100%" stopColor="#ff571a" />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
        <XAxis dataKey="t" type="number" scale="time" domain={["dataMin", "dataMax"]} tickFormatter={tick} axisLine={false} tickLine={false} tick={{ fill: "var(--faint)", fontSize: 11.5 }} minTickGap={48} dy={6} />
        <YAxis orientation="right" axisLine={false} tickLine={false} width={56} tick={{ fill: "var(--faint)", fontSize: 11.5, fontFamily: "var(--font-geist-mono)" }} tickFormatter={(v: number) => fmt(v, v < 10 ? 2 : 0)} />
        <RTooltip
          cursor={{ stroke: "var(--orange)", strokeWidth: 1, strokeDasharray: "3 3" }}
          content={({ active, payload }) => {
            if (!active || !payload?.length) return null;
            const p = payload[0].payload as { t: number; v: number };
            return (
              <div className="glass rounded-[12px] shadow-md px-3 py-2 bg-surface/90">
                <div className="text-[11.5px] text-muted">{new Date(p.t).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</div>
                <div className="mono text-[14px] font-semibold mt-0.5">{fmt(p.v, 4)} SOL routed</div>
              </div>
            );
          }}
        />
        <Area type="stepAfter" dataKey="v" stroke="url(#routedStroke)" strokeWidth={2} fill="url(#routedFill)" animationDuration={700} activeDot={{ r: 4.5, fill: "#ff571a", stroke: "var(--surface)", strokeWidth: 2.5 }} />
      </AreaChart>
    </ResponsiveContainer>
  );
}
