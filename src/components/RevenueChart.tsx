"use client";

import { useMemo, useState } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip as RTooltip, XAxis, YAxis } from "recharts";
import { TrendingUp } from "lucide-react";
import { AnimatedNumber, LogoMark, Segmented, Skeleton, useMounted } from "./ui";
import { cn, fmt, SOL_PRICE, usd, HOUR } from "@/lib/format";
import { revenueSeries, ageDaysFor } from "@/lib/mock";
import { useApp, useProject } from "@/store/useApp";

type Range = "24H" | "7D" | "30D" | "90D" | "ALL";

export function useRevenueBuckets(range: Range) {
  const { project, data } = useProject();
  const age = ageDaysFor(project.id, project.createdAt);
  const extra = Math.max(0, data.totalRevenue - data.baselineRevenue);
  const series = useMemo(() => revenueSeries(data.seed, data.baselineRevenue, age, extra), [data.seed, data.baselineRevenue, age, extra]);
  return useMemo(() => {
    const now = Date.now();
    const H = series.length;
    const cfg: Record<Range, { hours: number; bucket: number }> = {
      "24H": { hours: 24, bucket: 1 },
      "7D": { hours: 168, bucket: 4 },
      "30D": { hours: 720, bucket: 24 },
      "90D": { hours: 2160, bucket: 24 },
      ALL: { hours: H, bucket: 24 },
    };
    const { hours, bucket } = cfg[range];
    const span = Math.min(hours, H);
    const slice = series.slice(H - span);
    const points: { t: number; v: number }[] = [];
    for (let i = 0; i < slice.length; i += bucket) {
      const v = slice.slice(i, i + bucket).reduce((a, b) => a + b, 0);
      points.push({ t: now - (span - i) * HOUR, v });
    }
    const periodSum = slice.reduce((a, b) => a + b, 0);
    const total = data.totalRevenue;
    const before = total - periodSum;
    const change = range === "ALL" || before <= 0 ? null : (periodSum / before) * 100;
    return { points, periodSum, change, bucket };
  }, [series, range, data.totalRevenue]);
}

export function RevenueChart() {
  const [range, setRange] = useState<Range>("30D");
  const denom = useApp((s) => s.denomination);
  const setDenom = useApp((s) => s.setDenomination);
  const { data } = useProject();
  const { points, periodSum, change, bucket } = useRevenueBuckets(range);
  const ready = useMounted(300);
  const k = denom === "USD" ? SOL_PRICE : 1;
  const chartData = points.map((p) => ({ t: p.t, v: +(p.v * k).toFixed(4) }));
  const total = data.totalRevenue;

  const tickFmt = (t: number) => {
    const d = new Date(t);
    if (bucket < 24) return d.toLocaleTimeString("en-US", { hour: "numeric" });
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  };

  return (
    <div className="card relative overflow-hidden">
      {/* ambient brand light */}
      <div className="absolute -top-24 -right-24 size-[360px] rounded-full pointer-events-none" style={{ background: "radial-gradient(closest-side, rgba(255,122,26,0.13), rgba(255,122,26,0) 70%)" }} />
      <div className="relative flex flex-wrap items-start justify-between gap-4 px-6 pt-5">
        <div>
          <div className="flex items-center gap-2 text-[13px] text-muted font-medium">Total creator revenue</div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-[40px] leading-none font-semibold tracking-[-0.045em]">
              {denom === "SOL" ? <AnimatedNumber value={total} /> : <AnimatedNumber value={total * SOL_PRICE} prefix="$" />}
            </span>
            {denom === "SOL" && <span className="text-[18px] font-medium text-muted tracking-[-0.02em]">SOL</span>}
          </div>
          <div className="mt-2.5 flex items-center gap-2.5 text-[13px]">
            <span className="mono text-muted">{denom === "SOL" ? usd(total * SOL_PRICE) : `${fmt(total)} SOL`}</span>
            {change !== null ? (
              <span className="inline-flex items-center gap-1 h-[22px] px-2 rounded-full bg-pos-soft text-pos text-[12px] font-medium mono">
                <TrendingUp className="size-3.5" />+{fmt(change, 2)}%
              </span>
            ) : (
              <span className="text-[12px] text-muted">since launch</span>
            )}
            <span className="text-faint text-[12px]">
              {range === "ALL" ? "" : `${fmt(periodSum * k, 2)} ${denom} in ${range}`}
            </span>
          </div>
        </div>
        <div className="flex flex-col items-end gap-3">
          <div className="hidden sm:flex items-center gap-2.5 glass rounded-full pl-1.5 pr-3 py-1 shadow-sm">
            <span className="relative">
              <LogoMark size={26} />
              <span className="absolute -inset-1 rounded-full bg-orange/20 blur-md -z-10" />
            </span>
            <span className="text-[12px] font-medium text-fg-2">Auto-distributing</span>
            <span className="size-1.5 rounded-full bg-pos pulse-dot" />
          </div>
          <div className="flex items-center gap-2">
            <Segmented
              layoutId="denom"
              value={denom}
              onChange={setDenom}
              size="xs"
              options={[
                { value: "SOL", label: "SOL" },
                { value: "USD", label: "USD" },
              ]}
            />
            <Segmented
              layoutId="range"
              value={range}
              onChange={setRange}
              size="xs"
              options={(["24H", "7D", "30D", "90D", "ALL"] as Range[]).map((r) => ({ value: r, label: r }))}
            />
          </div>
        </div>
      </div>
      <div className="relative h-[260px] mt-3 -mx-1">
        {!ready ? (
          <div className="px-6 h-full flex items-end gap-1.5 pb-8">
            {Array.from({ length: 28 }).map((_, i) => (
              <Skeleton key={i} className="flex-1" />
            ))}
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chartData} margin={{ top: 10, right: 24, left: 16, bottom: 4 }}>
              <defs>
                <linearGradient id="revFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#ff571a" stopOpacity={0.22} />
                  <stop offset="70%" stopColor="#ff7a1a" stopOpacity={0.04} />
                  <stop offset="100%" stopColor="#ff7a1a" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="revStroke" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stopColor="#ffab42" />
                  <stop offset="45%" stopColor="#ff7a1a" />
                  <stop offset="100%" stopColor="#ff571a" />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
              <XAxis dataKey="t" tickFormatter={tickFmt} axisLine={false} tickLine={false} tick={{ fill: "var(--faint)", fontSize: 11.5 }} minTickGap={42} dy={6} />
              <YAxis
                orientation="right"
                axisLine={false}
                tickLine={false}
                width={56}
                tick={{ fill: "var(--faint)", fontSize: 11.5, fontFamily: "var(--font-geist-mono)" }}
                tickFormatter={(v: number) => (denom === "USD" ? `$${v >= 1000 ? fmt(v / 1000, 1) + "k" : fmt(v, 0)}` : fmt(v, v < 10 ? 1 : 0))}
              />
              <RTooltip
                cursor={{ stroke: "var(--orange)", strokeWidth: 1, strokeDasharray: "3 3" }}
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const p = payload[0].payload as { t: number; v: number };
                  const d = new Date(p.t);
                  return (
                    <div className="glass rounded-[12px] shadow-md px-3 py-2 bg-surface/90">
                      <div className="text-[11.5px] text-muted">
                        {bucket < 24
                          ? d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
                          : d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })}
                      </div>
                      <div className="mono text-[14px] font-semibold mt-0.5">{denom === "USD" ? usd(p.v) : `${fmt(p.v, 3)} SOL`}</div>
                    </div>
                  );
                }}
              />
              <Area type="monotone" dataKey="v" stroke="url(#revStroke)" strokeWidth={2} fill="url(#revFill)" animationDuration={700} activeDot={{ r: 4.5, fill: "#ff571a", stroke: "var(--surface)", strokeWidth: 2.5 }} />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>
      <div className={cn("h-3")} />
    </div>
  );
}
