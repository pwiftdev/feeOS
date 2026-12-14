"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowUpRight, Check, CircleCheck, Coins, Minus, Plus, RotateCcw, Scale, X } from "lucide-react";
import { AnimatedNumber, LogoMark } from "@/components/ui";
import { cn, fmt } from "@/lib/format";
import { DESTS, PRESETS, cumulative, pointAt, smoothPath, type FlowLayout, type PresetId } from "./model";

/* ------------------------------------------------------------------ */
/* state                                                               */
/* ------------------------------------------------------------------ */

export function useFlowDemo() {
  const [preset, setPreset] = useState<PresetId>("balanced");
  const [alloc, setAlloc] = useState<number[]>([...PRESETS[0].alloc]);
  const [amount, setAmount] = useState(100);
  const [received, setReceived] = useState([0, 0, 0, 0]);
  const [selected, setSelected] = useState<number | null>(null);
  const total = alloc.reduce((a, b) => a + b, 0);
  const valid = total === 100 && amount > 0;

  const choosePreset = (id: PresetId) => {
    setPreset(id);
    setAlloc([...PRESETS.find((p) => p.id === id)!.alloc]);
    setSelected(null);
  };
  const setOne = (i: number, v: number) => setAlloc((a) => a.map((x, k) => (k === i ? Math.max(0, Math.min(100, Math.round(v))) : x)));
  /** Keep the edited destination and scale the others so the total is 100%. */
  const balance = (keep: number | null) =>
    setAlloc((a) => {
      const fixed = keep === null ? 0 : a[keep];
      const others = a.map((x, i) => (i === keep ? 0 : x));
      const sum = others.reduce((s, x) => s + x, 0);
      const room = 100 - fixed;
      let next = a.map((x, i) => (i === keep ? x : sum ? Math.floor((x / sum) * room) : Math.floor(room / (keep === null ? 4 : 3))));
      let diff = 100 - next.reduce((s, x) => s + x, 0);
      const order = next.map((x, i) => i).filter((i) => i !== keep).sort((x, y) => next[y] - next[x]);
      for (let k = 0; diff > 0 && order.length; k++, diff--) next[order[k % order.length]]++;
      next = next.map((x) => Math.max(0, x));
      return next;
    });
  const reset = () => {
    setPreset("balanced");
    setAlloc([...PRESETS[0].alloc]);
    setAmount(100);
    setReceived([0, 0, 0, 0]);
    setSelected(null);
  };
  return { preset, alloc, amount, received, selected, total, valid, setAmount, setSelected, setReceived, choosePreset, setOne, balance, reset };
}

export type FlowDemoState = ReturnType<typeof useFlowDemo>;

/* ------------------------------------------------------------------ */
/* simulation                                                          */
/* ------------------------------------------------------------------ */

type Phase = "idle" | "source" | "trunk" | "vault" | "branches" | "done";

const T = { source: 420, trunk: 760, vault: 320, branch: 1150, stagger: 140 };

function useSimulation(layout: FlowLayout | null, demo: FlowDemoState) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [arrived, setArrived] = useState<boolean[]>([false, false, false, false]);
  const dots = useRef<(SVGCircleElement | null)[]>([]);
  const raf = useRef(0);
  const timers = useRef<number[]>([]);

  const cums = useMemo(() => layout?.paths.map(cumulative) ?? [], [layout]);

  const stop = useCallback(() => {
    cancelAnimationFrame(raf.current);
    timers.current.forEach(clearTimeout);
    timers.current = [];
    dots.current.forEach((d) => d?.setAttribute("opacity", "0"));
  }, []);

  useEffect(() => stop, [stop]);

  const run = useCallback(() => {
    if (!layout || !demo.valid) return;
    stop();
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const amount = demo.amount;
    const shares = demo.alloc.map((p) => (amount * p) / 100);
    setArrived([false, false, false, false]);
    if (reduce) {
      demo.setReceived((r) => r.map((x, i) => +(x + shares[i]).toFixed(4)));
      setArrived([true, true, true, true]);
      setPhase("done");
      timers.current.push(window.setTimeout(() => setPhase("idle"), 3200));
      return;
    }
    setPhase("source");
    const t0 = performance.now();
    const tTrunk = T.source;
    const tVault = tTrunk + T.trunk;
    const tBranch = tVault + T.vault;
    const done = [false, false, false, false];
    const step = (now: number) => {
      const t = now - t0;
      const ph: Phase = t < tTrunk ? "source" : t < tVault ? "trunk" : t < tBranch ? "vault" : "branches";
      setPhase((p) => (p === ph ? p : ph));
      layout.paths.forEach((pts, i) => {
        const cum = cums[i];
        const splitLen = cum[layout.split];
        const total = cum[cum.length - 1];
        for (let k = 0; k < 3; k++) {
          const el = dots.current[i * 3 + k];
          if (!el) continue;
          const lag = k * 70;
          let d = -1;
          if (t - lag >= tTrunk && t - lag < tVault) d = ((t - lag - tTrunk) / T.trunk) * splitLen;
          const bs = tBranch + i * T.stagger;
          if (t - lag >= bs) d = splitLen + Math.min(1, (t - lag - bs) / T.branch) * (total - splitLen);
          const visible = d >= 0 && (t - lag < bs + T.branch);
          if (!visible || (i > 0 && d < splitLen)) {
            el.setAttribute("opacity", "0");
            continue;
          }
          const p = pointAt(pts, cum, d);
          el.setAttribute("cx", p.x.toFixed(1));
          el.setAttribute("cy", p.y.toFixed(1));
          el.setAttribute("opacity", String(1 - k * 0.3));
        }
        if (!done[i] && t >= tBranch + i * T.stagger + T.branch) {
          done[i] = true;
          demo.setReceived((r) => r.map((x, k) => (k === i ? +(x + shares[i]).toFixed(4) : x)));
          setArrived((a) => a.map((x, k) => (k === i ? true : x)));
        }
      });
      if (done.every(Boolean)) {
        dots.current.forEach((d) => d?.setAttribute("opacity", "0"));
        setPhase("done");
        timers.current.push(window.setTimeout(() => setPhase("idle"), 3600));
        return;
      }
      raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
  }, [layout, demo, cums, stop]);

  return { phase, arrived, dots, run, running: phase !== "idle" && phase !== "done" };
}

/* ------------------------------------------------------------------ */
/* view                                                                */
/* ------------------------------------------------------------------ */

const handle = "absolute size-[9px] rounded-full bg-white border-[2px] border-[#FF571A] shadow-[0_0_0_3px_rgba(255,87,26,0.12)]";

export function FlowDiagram({ layout, demo, drawPaths = true, className, pathsReveal = 1 }: { layout: FlowLayout; demo: FlowDemoState; drawPaths?: boolean; className?: string; pathsReveal?: number }) {
  const sim = useSimulation(layout, demo);
  const { alloc, amount, received, selected } = demo;
  const horizontal = layout.orientation === "horizontal";
  const pathD = useMemo(() => layout.paths.map(smoothPath), [layout]);
  const active = (i: number) => sim.phase === "branches" && !sim.arrived[i];

  return (
    <div className={cn("relative", className)} style={{ width: layout.W, height: layout.H }}>
      {/* connections */}
      <svg className="absolute inset-0 overflow-visible pointer-events-none" width={layout.W} height={layout.H} aria-hidden>
        <defs>
          <filter id="fd-glow" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="3" />
          </filter>
        </defs>
        {drawPaths &&
          pathD.map((d, i) => (
            <path key={`b${i}`} d={d} fill="none" stroke="#FF571A" strokeOpacity={0.9} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" pathLength={1} strokeDasharray="1 1" strokeDashoffset={1 - pathsReveal} />
          ))}
        {/* directional flow */}
        {pathD.map((d, i) => (
          <path key={`f${i}`} d={d} fill="none" stroke="#FFFFFF" strokeOpacity={0.85} strokeWidth={1.2} strokeDasharray="2 14" className="flow-dash" style={{ opacity: pathsReveal }} />
        ))}
        {/* simulation pulses */}
        {layout.paths.map((_, i) =>
          [0, 1, 2].map((k) => (
            <g key={`${i}-${k}`}>
              <circle ref={(el) => void (sim.dots.current[i * 3 + k] = el)} r={k === 0 ? 5 : 3.5} fill={k === 0 ? "#FFAB52" : "#FF571A"} opacity={0} filter={k === 0 ? "url(#fd-glow)" : undefined} />
            </g>
          )),
        )}
      </svg>

      {/* source */}
      <div
        className={cn(
          "absolute rounded-[18px] bg-white border transition-[box-shadow,border-color] duration-300",
          sim.phase === "source" ? "border-[#FF571A] shadow-[0_0_0_4px_rgba(255,87,26,0.16),0_18px_40px_-14px_rgba(255,87,26,0.55)]" : "border-[#E8E8E5] shadow-[0_1px_2px_rgba(17,17,17,0.04),0_12px_32px_-16px_rgba(17,17,17,0.22)]",
        )}
        style={{ left: layout.source.x, top: layout.source.y, width: layout.source.w, height: layout.source.h }}
      >
        <div className="p-3.5 h-full flex flex-col">
          <div className="flex items-center gap-2.5">
            <span className="size-8 rounded-[10px] bg-[#FFF1EA] text-[#FF571A] flex items-center justify-center">
              <Coins className="size-4" />
            </span>
            <div className="min-w-0">
              <div className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[#D93A0A]">Source</div>
              <div className="text-[13.5px] font-semibold tracking-[-0.01em] text-[#111]">Creator fees</div>
            </div>
          </div>
          <label className="mt-auto flex items-center gap-2 h-9 pl-3 pr-2 rounded-[11px] border border-[#E8E8E5] bg-[#FAF9F6] focus-within:border-[#FF571A]/60 focus-within:ring-[3px] focus-within:ring-[#FF571A]/12 transition">
            <span className="sr-only">Incoming creator fees in SOL</span>
            <input
              type="number"
              inputMode="decimal"
              min={0.01}
              max={100000}
              step="any"
              value={Number.isFinite(amount) ? amount : ""}
              onChange={(e) => demo.setAmount(Math.max(0, Math.min(100000, parseFloat(e.target.value) || 0)))}
              className="w-full min-w-0 bg-transparent outline-none mono text-[15px] font-semibold tracking-[-0.02em] text-[#111] [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
              aria-label="Incoming SOL amount"
            />
            <span className="text-[11.5px] font-medium text-[#737373]">SOL</span>
          </label>
        </div>
        <span className={cn(handle, horizontal ? "-right-[5px] top-1/2 -translate-y-1/2" : "left-1/2 -bottom-[5px] -translate-x-1/2")} />
      </div>

      {/* vault */}
      <div
        className={cn(
          "absolute rounded-[20px] overflow-hidden bg-white border transition-[box-shadow,border-color] duration-300",
          sim.phase === "vault" || sim.phase === "trunk" ? "border-[#FF571A] shadow-[0_0_0_5px_rgba(255,87,26,0.16),0_20px_48px_-14px_rgba(255,87,26,0.6)]" : "border-[#FF571A]/25 shadow-[0_10px_30px_-12px_rgba(255,87,26,0.35),0_1px_2px_rgba(17,17,17,0.04)]",
        )}
        style={{ left: layout.vault.x, top: layout.vault.y, width: layout.vault.w, height: layout.vault.h }}
      >
        <div className="absolute inset-0 pointer-events-none" style={{ background: "radial-gradient(100% 70% at 15% 0%, rgba(255,171,66,0.22), rgba(255,122,26,0.06) 45%, transparent 75%)" }} />
        <div className="relative p-3.5 h-full flex flex-col">
          <div className="flex items-start justify-between">
            <LogoMark size={horizontal ? 40 : 34} className="drop-shadow-[0_8px_16px_rgba(217,58,10,0.35)]" />
            <span className="inline-flex items-center gap-1 h-5 px-1.5 rounded-full bg-white/80 border border-[#E8E8E5] text-[10.5px] font-medium text-[#737373]">
              <span className="size-1.5 rounded-full bg-[#169B62] pulse-dot" /> Demo
            </span>
          </div>
          <div className="mt-auto">
            <div className="text-[13.5px] font-semibold tracking-[-0.01em] text-[#111]">feeOS Vault</div>
            <div className="flex items-baseline justify-between mt-0.5">
              <span className="mono text-[14px] font-semibold tracking-[-0.02em] text-[#111]">{sim.phase === "trunk" || sim.phase === "vault" ? `${fmt(amount)} SOL` : "Routing"}</span>
              <span className="text-[11px] text-[#737373]">{alloc.filter((a) => a > 0).length} outputs</span>
            </div>
          </div>
        </div>
        <span className={cn(handle, horizontal ? "-left-[5px] top-1/2 -translate-y-1/2" : "left-1/2 -top-[5px] -translate-x-1/2")} />
        <span className={cn(handle, horizontal ? "-right-[5px] top-1/2 -translate-y-1/2" : "left-1/2 -bottom-[5px] -translate-x-1/2")} />
      </div>

      {/* destinations */}
      {layout.dests.map((b, i) => {
        const d = DESTS[i];
        const Icon = d.icon;
        const sel = selected === i;
        return (
          <div key={d.key} className="absolute" style={{ left: b.x, top: b.y, width: b.w, height: b.h }}>
            <button
              onClick={() => demo.setSelected(sel ? null : i)}
              aria-expanded={sel}
              aria-label={`${d.label}, ${alloc[i]} percent. Edit allocation`}
              className={cn(
                "press group relative size-full text-left rounded-[16px] bg-white border transition-[box-shadow,border-color,transform] duration-200 hover:-translate-y-px",
                sel ? "border-[#FF571A] shadow-[0_0_0_3px_rgba(255,87,26,0.16),0_14px_32px_-14px_rgba(17,17,17,0.3)]" : active(i) ? "border-[#FF571A]/60 shadow-[0_0_0_4px_rgba(255,87,26,0.1)]" : "border-[#E8E8E5] shadow-[0_1px_2px_rgba(17,17,17,0.04),0_10px_28px_-16px_rgba(17,17,17,0.25)] hover:border-[#DCDCD8]",
              )}
            >
              <span className={cn(handle, horizontal ? "-left-[5px] top-1/2 -translate-y-1/2" : "left-1/2 -top-[5px] -translate-x-1/2")} />
              <div className={cn("h-full p-3 flex", horizontal ? "items-center gap-3" : "flex-col justify-between")}>
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="size-9 shrink-0 rounded-[11px] flex items-center justify-center border border-[#E8E8E5] bg-gradient-to-b from-white to-[#FBFBFA] shadow-[inset_0_1px_0_rgba(255,255,255,0.8)]" style={{ color: d.color }}>
                    <Icon className="size-[17px]" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-semibold tracking-[-0.01em] text-[#111] truncate">{d.label}</div>
                    <div className="text-[11.5px] text-[#737373] truncate">{horizontal ? d.sub : `${alloc[i]}%`}</div>
                  </div>
                </div>
                <div className={cn("flex flex-col", horizontal ? "ml-auto items-end" : "items-start")}>
                  {horizontal && <span className="mono text-[18px] font-semibold tracking-[-0.03em] text-[#111] leading-none">{alloc[i]}%</span>}
                  <span className={cn("mono text-[11.5px] mt-1 tabular-nums whitespace-nowrap", received[i] > 0 ? "text-[#169B62]" : "text-[#A3A3A0]")}>
                    +<AnimatedNumber value={received[i]} decimals={2} /> SOL
                  </span>
                </div>
              </div>
              <AnimatePresence>
                {sim.arrived[i] && sim.phase !== "idle" && (
                  <motion.span
                    initial={{ opacity: 0, scale: 0.6 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0 }}
                    className="absolute -top-2 -right-2 size-5 rounded-full bg-[#169B62] text-white flex items-center justify-center shadow-[0_4px_10px_-2px_rgba(22,155,98,0.5)]"
                  >
                    <Check className="size-3" strokeWidth={3} />
                  </motion.span>
                )}
              </AnimatePresence>
            </button>
            <AnimatePresence>{sel && <AllocPopover i={i} demo={demo} horizontal={horizontal} box={b} layoutW={layout.W} />}</AnimatePresence>
          </div>
        );
      })}

      <FlowControls demo={demo} sim={sim} horizontal={horizontal} frame={layout.frame} />
    </div>
  );
}

function AllocPopover({ i, demo, horizontal, box, layoutW }: { i: number; demo: FlowDemoState; horizontal: boolean; box: { x: number; w: number }; layoutW: number }) {
  const d = DESTS[i];
  const v = demo.alloc[i];
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && demo.setSelected(null);
    const c = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (ref.current && !ref.current.contains(t) && !t.closest("[aria-expanded]")) demo.setSelected(null);
    };
    window.addEventListener("keydown", k);
    window.addEventListener("mousedown", c);
    return () => {
      window.removeEventListener("keydown", k);
      window.removeEventListener("mousedown", c);
    };
  }, [demo]);
  const width = 264;
  // horizontal: open to the left of the card; vertical: below, clamped inside the diagram
  const style = horizontal ? { right: box.w + 14, top: -6 } : { top: "calc(100% + 10px)", left: Math.max(-box.x, Math.min(0, layoutW - box.x - width)) };
  return (
    <motion.div
      ref={ref}
      initial={{ opacity: 0, y: 6, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 4, scale: 0.98 }}
      transition={{ duration: 0.16 }}
      className="absolute z-30 rounded-[16px] bg-white border border-[#E8E8E5] shadow-[0_2px_4px_rgba(17,17,17,0.04),0_24px_64px_-16px_rgba(17,17,17,0.3)] p-3.5"
      style={{ width, ...style }}
      role="dialog"
      aria-label={`${d.label} allocation`}
    >
      <div className="flex items-center justify-between">
        <div className="text-[13px] font-semibold text-[#111]">{d.label}</div>
        <button onClick={() => demo.setSelected(null)} className="press size-6 rounded-[7px] flex items-center justify-center text-[#737373] hover:bg-[#F5F5F3]" aria-label="Close">
          <X className="size-3.5" />
        </button>
      </div>
      <div className="mt-3 flex items-center gap-2">
        <button className="press size-8 rounded-[9px] border border-[#E8E8E5] flex items-center justify-center hover:bg-[#F5F5F3]" onClick={() => demo.setOne(i, v - 1)} aria-label="Decrease">
          <Minus className="size-3.5" />
        </button>
        <div className="flex-1 h-8 rounded-[9px] border border-[#E8E8E5] flex items-center justify-center gap-0.5 focus-within:border-[#FF571A]/60">
          <input
            type="number"
            min={0}
            max={100}
            value={v}
            onChange={(e) => demo.setOne(i, parseInt(e.target.value || "0", 10))}
            className="w-10 text-center bg-transparent outline-none mono text-[15px] font-semibold [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
            aria-label={`${d.label} percentage`}
          />
          <span className="text-[13px] text-[#737373]">%</span>
        </div>
        <button className="press size-8 rounded-[9px] border border-[#E8E8E5] flex items-center justify-center hover:bg-[#F5F5F3]" onClick={() => demo.setOne(i, v + 1)} aria-label="Increase">
          <Plus className="size-3.5" />
        </button>
      </div>
      <input type="range" min={0} max={100} value={v} onChange={(e) => demo.setOne(i, +e.target.value)} className="landing-range mt-3 w-full" style={{ ["--v" as string]: `${v}%` }} aria-label={`${d.label} allocation slider`} />
      <div className="mt-2 flex items-center justify-between text-[11.5px]">
        <span className="text-[#737373]">
          Receives <span className="mono text-[#111]">{fmt((demo.amount * v) / 100)} SOL</span>
        </span>
        {demo.total !== 100 && (
          <button className="press inline-flex items-center gap-1 text-[#D93A0A] font-medium hover:underline" onClick={() => demo.balance(i)}>
            <Scale className="size-3" /> Balance others
          </button>
        )}
      </div>
    </motion.div>
  );
}

function FlowControls({ demo, sim, horizontal, frame }: { demo: FlowDemoState; sim: ReturnType<typeof useSimulation>; horizontal: boolean; frame: FlowLayout["frame"] }) {
  const over = demo.total - 100;
  return (
    <div className={cn("absolute flex gap-3", horizontal ? "items-center justify-between flex-wrap" : "flex-col items-stretch")} style={{ left: frame.left, width: frame.right - frame.left, top: frame.bottom + (horizontal ? 30 : 20) }}>
      <div className={cn("p-1 bg-white/80 border border-[#E8E8E5] shadow-[0_1px_2px_rgba(17,17,17,0.04)]", horizontal ? "flex items-center gap-1 rounded-full" : "grid grid-cols-2 gap-1 rounded-[20px]")} role="radiogroup" aria-label="Example workflows">
        {PRESETS.map((p) => (
          <button
            key={p.id}
            role="radio"
            aria-checked={demo.preset === p.id}
            onClick={() => demo.choosePreset(p.id)}
            className={cn("press relative h-8 px-3.5 rounded-full text-[12.5px] font-medium whitespace-nowrap transition-colors", demo.preset === p.id ? "text-white" : "text-[#3a3a3a] hover:text-[#111]")}
          >
            {demo.preset === p.id && <motion.span layoutId="preset-pill" className="absolute inset-0 rounded-full bg-[#111]" transition={{ type: "spring", stiffness: 500, damping: 38 }} />}
            <span className="relative">{p.name}</span>
          </button>
        ))}
      </div>
      <div className={cn("flex items-center gap-2", !horizontal && "flex-wrap")}>
        <span
          className={cn("inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-[12px] font-medium border whitespace-nowrap", !horizontal && "mr-auto", over === 0 ? "bg-[#E8F6EF] border-[#169B62]/15 text-[#169B62]" : "bg-[#FDECED] border-[#E5484D]/20 text-[#C62F35]")}
          role="status"
          aria-live="polite"
        >
          {over === 0 ? <CircleCheck className="size-3.5" /> : <Scale className="size-3.5" />}
          {over === 0 ? "100% allocated" : `${demo.total}% — ${over > 0 ? "over" : "under"} by ${Math.abs(over)}%`}
        </span>
        {over !== 0 && (
          <button onClick={() => demo.balance(demo.selected)} className="press h-8 px-3 rounded-full text-[12px] font-medium text-[#111] border border-[#E8E8E5] bg-white hover:bg-[#F5F5F3]">
            Balance
          </button>
        )}
        <button onClick={demo.reset} className="press inline-flex items-center gap-1.5 h-10 px-3.5 rounded-full text-[13px] font-medium text-[#3a3a3a] hover:text-[#111] hover:bg-black/[0.04]">
          <RotateCcw className="size-3.5" /> Reset
        </button>
        <button
          onClick={sim.run}
          disabled={!demo.valid || sim.running}
          className={cn("press btn-molten inline-flex items-center justify-center gap-1.5 pl-4.5 pr-4 rounded-full text-[13.5px] font-semibold text-white whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed", horizontal ? "h-10" : "h-12 basis-full mt-1")}
        >
          {sim.running ? "Simulating…" : "Simulate flow"} <ArrowUpRight className="size-4" />
        </button>
      </div>
      <AnimatePresence>
        {sim.phase === "done" && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 4 }}
            className={cn("inline-flex items-center gap-2 h-9 px-3.5 rounded-full bg-[#111] text-white text-[12.5px] shadow-[0_12px_32px_-12px_rgba(17,17,17,0.5)]", horizontal ? "absolute left-1/2 -translate-x-1/2 -top-[64px]" : "self-start")}
            role="status"
          >
            <CircleCheck className="size-4 text-[#2FBF7F]" />
            Distributed {fmt(demo.amount)} SOL to {demo.alloc.filter((a) => a > 0).length} destinations
            <span className="text-white/50">· simulated</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
