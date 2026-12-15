"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { motion } from "framer-motion";
import { BadgeCheck, Lock } from "lucide-react";
import { LogoMark, Tooltip } from "./ui";
import { cn, fmt } from "@/lib/format";

export interface FlowOutput {
  id: string;
  label: string;
  pct: number;
  amount: number;
  token: string;
  verified: boolean;
  icon: ReactNode;
  sub?: string;
  locked?: boolean;
}

const COLORS = ["#ff571a", "#ff7a1a", "#ffab42", "#d93a0a", "#b3261e", "#670f26"];

export function DistributionFlow({ outputs, vaultLabel = "feeOS Vault", vaultSub, compact }: { outputs: FlowOutput[]; vaultLabel?: string; vaultSub?: string; compact?: boolean }) {
  const wrap = useRef<HTMLDivElement>(null);
  const vaultRef = useRef<HTMLDivElement>(null);
  const destRefs = useRef<(HTMLDivElement | null)[]>([]);
  const [geo, setGeo] = useState<{ w: number; h: number; from: { x: number; y: number }; to: { x: number; y: number }[] } | null>(null);
  const [hover, setHover] = useState<number | null>(null);

  useLayoutEffect(() => {
    const measure = () => {
      const w = wrap.current;
      const v = vaultRef.current;
      if (!w || !v) return;
      const wr = w.getBoundingClientRect();
      const vr = v.getBoundingClientRect();
      const to = destRefs.current.slice(0, outputs.length).map((d) => {
        const r = d?.getBoundingClientRect();
        return r ? { x: r.left - wr.left, y: r.top - wr.top + r.height / 2 } : { x: 0, y: 0 };
      });
      setGeo({ w: wr.width, h: wr.height, from: { x: vr.right - wr.left, y: vr.top - wr.top + vr.height / 2 }, to });
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (wrap.current) ro.observe(wrap.current);
    return () => ro.disconnect();
  }, [outputs.length]);

  return (
    <div ref={wrap} className={cn("relative grid items-center gap-y-2.5", compact ? "grid-cols-[150px_1fr_minmax(200px,280px)]" : "grid-cols-[170px_1fr_minmax(240px,320px)]")}>
      {geo && (
        <svg className="absolute inset-0 pointer-events-none" width={geo.w} height={geo.h} aria-hidden>
          <defs>
            {outputs.map((o, i) => (
              <linearGradient key={o.id} id={`df-g-${o.id}`} gradientUnits="userSpaceOnUse" x1={geo.from.x} y1={0} x2={geo.to[i]?.x ?? 0} y2={0}>
                <stop offset="0%" stopColor="#ff571a" stopOpacity={0.9} />
                <stop offset="100%" stopColor={COLORS[i % COLORS.length]} stopOpacity={0.65} />
              </linearGradient>
            ))}
          </defs>
          {outputs.map((o, i) => {
            const t = geo.to[i];
            if (!t) return null;
            const dx = (t.x - geo.from.x) * 0.5;
            const d = `M ${geo.from.x} ${geo.from.y} C ${geo.from.x + dx} ${geo.from.y}, ${t.x - dx} ${t.y}, ${t.x} ${t.y}`;
            const dim = hover !== null && hover !== i;
            const sw = 1.25 + o.pct / 14;
            const count = Math.max(1, Math.round(o.pct / 12));
            return (
              <g key={o.id} style={{ opacity: dim ? 0.18 : 1, transition: "opacity 200ms" }}>
                <path d={d} fill="none" stroke="var(--line)" strokeWidth={sw + 3} strokeLinecap="round" />
                <motion.path
                  d={d}
                  fill="none"
                  stroke={`url(#df-g-${o.id})`}
                  strokeWidth={sw}
                  strokeLinecap="round"
                  initial={{ pathLength: 0 }}
                  animate={{ pathLength: 1 }}
                  transition={{ duration: 0.9, delay: 0.1 + i * 0.08, ease: [0.2, 0.8, 0.2, 1] }}
                />
                {Array.from({ length: count }).map((_, k) => (
                  <circle key={k} r={2.4} fill="#fff" stroke="#ff571a" strokeWidth={1.5} className="motion-particle">
                    <animateMotion dur={`${2.6 + i * 0.25}s`} repeatCount="indefinite" begin={`-${(k * (2.6 + i * 0.25)) / count}s`} path={d} keyPoints="0;1" keyTimes="0;1" calcMode="spline" keySplines="0.4 0 0.6 1" />
                  </circle>
                ))}
              </g>
            );
          })}
        </svg>
      )}

      <div className="relative z-[1] row-span-full col-start-1" style={{ gridRow: `1 / span ${Math.max(1, outputs.length)}` }}>
        <div ref={vaultRef} className="relative rounded-[18px] p-3.5 bg-surface border border-line shadow-sm">
          <div className="absolute -inset-px rounded-[18px] pointer-events-none" style={{ background: "radial-gradient(80% 60% at 30% 0%, rgba(255,122,26,0.10), transparent 70%)" }} />
          <LogoMark size={compact ? 36 : 42} className="drop-shadow-[0_6px_12px_rgba(217,58,10,0.3)]" />
          <div className="relative mt-3 text-[13.5px] font-semibold tracking-[-0.01em]">{vaultLabel}</div>
          {vaultSub && <div className="relative mono text-[12px] text-muted mt-0.5">{vaultSub}</div>}
          <span className="absolute top-1/2 -right-[5px] -translate-y-1/2 size-2.5 rounded-full bg-orange ring-[3px] ring-surface" />
        </div>
      </div>

      {outputs.map((o, i) => (
        <div
          key={o.id}
          ref={(el) => {
            destRefs.current[i] = el;
          }}
          onMouseEnter={() => setHover(i)}
          onMouseLeave={() => setHover(null)}
          className={cn(
            "relative z-[1] col-start-3 flex items-center gap-3 rounded-[14px] border bg-surface px-3 transition-all duration-200",
            compact ? "py-2" : "py-2.5",
            hover === i ? "border-orange/40 shadow-sm -translate-x-0.5" : "border-line shadow-xs",
          )}
          style={{ gridRow: i + 1 }}
        >
          <span className="absolute top-1/2 -left-[5px] -translate-y-1/2 size-2.5 rounded-full ring-[3px] ring-surface" style={{ background: COLORS[i % COLORS.length] }} />
          <span className="icon-glass size-8 rounded-[10px] flex items-center justify-center text-fg-2 [&>svg]:size-4 shrink-0">{o.icon}</span>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-[13px] font-medium truncate">{o.label}</span>
              {o.verified && (
                <Tooltip content="Recipient ownership verified">
                  <BadgeCheck className="size-3.5 text-pos" />
                </Tooltip>
              )}
              {o.locked && (
                <Tooltip content="Locked by a revenue commitment">
                  <Lock className="size-3 text-orange" />
                </Tooltip>
              )}
            </div>
            <div className="mono text-[11.5px] text-muted truncate">
              {o.sub ?? `${fmt(o.amount, 2)} ${o.token} received`}
            </div>
          </div>
          <div className="mono text-[15px] font-semibold tracking-[-0.02em] text-fg">{fmt(o.pct, o.pct % 1 ? 2 : 0)}%</div>
        </div>
      ))}
    </div>
  );
}
