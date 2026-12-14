"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useInView, useReducedMotion } from "framer-motion";
import Link from "next/link";
import { ArrowLeftRight, ArrowUpRight, CircleCheck, CodeXml, Coins, GitBranch, Landmark, Lock, MousePointer2, Play, RotateCcw, Split, UsersRound, Wallet } from "lucide-react";
import { LogoMark } from "@/components/ui";
import { cn, fmt } from "@/lib/format";

const EASE = [0.22, 1, 0.36, 1] as const;

function Reveal({ children, className, delay = 0 }: { children: React.ReactNode; className?: string; delay?: number }) {
  return (
    <motion.div className={className} initial={{ opacity: 0, y: 28 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.25 }} transition={{ duration: 0.9, delay, ease: EASE }}>
      {children}
    </motion.div>
  );
}

/** Renders fixed-size artwork scaled to its container width. */
function Scaled({ w, h, children, className }: { w: number; h: number; children: React.ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [s, setS] = useState(1);
  useLayoutEffect(() => {
    const el = ref.current!;
    const ro = new ResizeObserver(() => setS(Math.min(1.25, el.clientWidth / w)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [w]);
  return (
    <div ref={ref} className={cn("relative w-full", className)} style={{ height: h * s }}>
      <div className="absolute left-0 top-0 origin-top-left" style={{ width: w, height: h, transform: `scale(${s})` }}>
        {children}
      </div>
    </div>
  );
}

const panel = "rounded-[28px] bg-white border border-[#E8E8E5] shadow-[0_1px_2px_rgba(17,17,17,0.04),0_30px_80px_-40px_rgba(17,17,17,0.35)]";

/* ------------------------------------------------------------------ */
/* 1 — miniature Flow Studio                                            */
/* ------------------------------------------------------------------ */

type StudioStep = 0 | 1 | 2 | 3 | 4 | 5;
// 0 rest · 1 cursor to library · 2 dragging card · 3 dropped · 4 drawing edge · 5 connected

function MiniStudio() {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { amount: 0.45 });
  const reduce = useReducedMotion();
  const [step, setStep] = useState<StudioStep>(reduce ? 5 : 0);
  const [run, setRun] = useState(0);

  useEffect(() => {
    if (reduce) {
      setStep(5);
      return;
    }
    if (!inView) return;
    const seq: [StudioStep, number][] = [
      [0, 0],
      [1, 500],
      [2, 1400],
      [3, 2500],
      [4, 3200],
      [5, 4300],
    ];
    const ts = seq.map(([s, t]) => window.setTimeout(() => setStep(s), t));
    const loop = window.setTimeout(() => setRun((r) => r + 1), 9000);
    return () => {
      ts.forEach(clearTimeout);
      clearTimeout(loop);
    };
  }, [inView, run, reduce]);

  // artwork coordinates (560 × 400)
  const LIB = { x: 18, y: 18, w: 150 };
  const VAULT = { x: 210, y: 150, w: 150, h: 92 };
  const DESTS = [
    { y: 40, label: "Development", icon: CodeXml, pct: step >= 5 ? 35 : 40 },
    { y: 150, label: "Treasury", icon: Landmark, pct: step >= 5 ? 25 : 30 },
    { y: 260, label: "Community", icon: UsersRound, pct: step >= 5 ? 25 : 30 },
  ];
  const NEW = { x: 388, y: 330 };
  const DX = 388;
  const cursor =
    step === 0 ? { x: 470, y: 370 } : step === 1 ? { x: 80, y: 148 } : step === 2 ? { x: NEW.x + 60, y: NEW.y + 18 } : step === 3 ? { x: NEW.x + 70, y: NEW.y + 30 } : step === 4 ? { x: VAULT.x + VAULT.w + 2, y: VAULT.y + VAULT.h / 2 } : { x: NEW.x + 4, y: NEW.y + 22 };
  const edge = (y: number) => {
    const sx = VAULT.x + VAULT.w;
    const sy = VAULT.y + VAULT.h / 2;
    const tx = DX;
    const ty = y + 22;
    return `M${sx},${sy} C${sx + 50},${sy} ${tx - 50},${ty} ${tx},${ty}`;
  };

  return (
    <div ref={ref} className={cn(panel, "relative overflow-hidden")}>
      <div className="flex items-center justify-between h-12 px-4 border-b border-[#EFEFEC]">
        <div className="flex items-center gap-2 text-[12.5px] font-medium text-[#3a3a3a]">
          <GitBranch className="size-3.5 text-[#FF571A]" /> Flow Studio
          <span className="text-[#A3A3A0]">/</span> Main revenue flow
        </div>
        <button onClick={() => { setStep(0); setRun((r) => r + 1); }} className="press inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full text-[11.5px] font-medium text-[#3a3a3a] hover:bg-[#F5F5F3]" aria-label="Replay the Flow Studio demo">
          <RotateCcw className="size-3" /> Replay
        </button>
      </div>
      <Scaled w={560} h={400}>
        <div className="absolute inset-0" style={{ backgroundImage: "radial-gradient(#e2e1dc 1px, transparent 1px)", backgroundSize: "18px 18px" }} />
        {/* library */}
        <div className="absolute rounded-[16px] bg-white/90 border border-[#E8E8E5] p-2 shadow-[0_8px_24px_-14px_rgba(17,17,17,0.25)]" style={{ left: LIB.x, top: LIB.y, width: LIB.w }}>
          <div className="text-[9.5px] font-semibold uppercase tracking-[0.08em] text-[#A3A3A0] px-1.5 pb-1.5">Destinations</div>
          {[
            { label: "Wallet", icon: Wallet },
            { label: "Swap", icon: ArrowLeftRight },
            { label: "Contributors", icon: UsersRound, target: true },
            { label: "Split", icon: Split },
          ].map((m) => (
            <div key={m.label} className={cn("flex items-center gap-2 h-9 px-1.5 rounded-[10px] text-[12px] font-medium text-[#3a3a3a] transition-colors", m.target && (step === 1 || step === 2) && "bg-[#FFF1EA] text-[#D93A0A]")}>
              <span className="size-6 rounded-[7px] border border-[#E8E8E5] flex items-center justify-center bg-white">
                <m.icon className="size-3.5" />
              </span>
              {m.label}
            </div>
          ))}
        </div>

        <svg className="absolute inset-0" width={560} height={400} aria-hidden>
          {DESTS.map((d) => (
            <path key={d.label} d={edge(d.y)} fill="none" stroke="#FF571A" strokeWidth={1.6} strokeOpacity={0.85} />
          ))}
          {step >= 4 && (
            <motion.path
              d={edge(NEW.y - 0)}
              fill="none"
              stroke="#FF571A"
              strokeWidth={1.6}
              strokeDasharray={step === 4 ? "4 4" : undefined}
              initial={{ pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={{ duration: reduce ? 0 : 1, ease: EASE }}
            />
          )}
          {DESTS.map((d) => (
            <path key={`f${d.label}`} d={edge(d.y)} fill="none" stroke="#fff" strokeWidth={1} strokeDasharray="2 12" className="flow-dash" />
          ))}
          {step >= 5 && <path d={edge(NEW.y)} fill="none" stroke="#fff" strokeWidth={1} strokeDasharray="2 12" className="flow-dash" />}
        </svg>

        {/* vault */}
        <div className="absolute rounded-[18px] bg-white border border-[#FF571A]/25 shadow-[0_10px_30px_-12px_rgba(255,87,26,0.35)] p-3" style={{ left: VAULT.x, top: VAULT.y, width: VAULT.w, height: VAULT.h }}>
          <LogoMark size={30} />
          <div className="mt-2 text-[12.5px] font-semibold">feeOS Vault</div>
          <div className="text-[10.5px] text-[#737373]">{step >= 5 ? "4 outputs" : "3 outputs"} · 100%</div>
          <span className="absolute -right-[5px] top-1/2 -translate-y-1/2 size-[9px] rounded-full bg-white border-2 border-[#FF571A]" />
        </div>

        {/* destinations */}
        {DESTS.map((d) => (
          <div key={d.label} className="absolute flex items-center gap-2 rounded-[13px] bg-white border border-[#E8E8E5] shadow-[0_6px_20px_-14px_rgba(17,17,17,0.3)] pl-2 pr-2.5" style={{ left: DX, top: d.y, width: 160, height: 44 }}>
            <span className="absolute -left-[5px] top-1/2 -translate-y-1/2 size-[9px] rounded-full bg-white border-2 border-[#FF571A]" />
            <span className="size-7 rounded-[8px] border border-[#E8E8E5] flex items-center justify-center text-[#FF571A]">
              <d.icon className="size-3.5" />
            </span>
            <span className="text-[11.5px] font-semibold flex-1 truncate">{d.label}</span>
            <motion.span key={d.pct} initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} className="mono text-[11.5px] font-semibold">
              {d.pct}%
            </motion.span>
          </div>
        ))}

        {/* the new node */}
        <AnimatePresence>
          {step === 2 && (
            <motion.div
              key="ghost"
              initial={{ left: 30, top: 118, opacity: 0.9, rotate: -2 }}
              animate={{ left: NEW.x, top: NEW.y, opacity: 0.9, rotate: 2 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 1, ease: EASE }}
              className="absolute flex items-center gap-2 rounded-[13px] bg-white border border-[#FF571A]/50 shadow-[0_18px_40px_-12px_rgba(255,87,26,0.45)] pl-2 pr-2.5"
              style={{ width: 160, height: 44 }}
            >
              <span className="size-7 rounded-[8px] border border-[#E8E8E5] flex items-center justify-center text-[#FF571A]">
                <UsersRound className="size-3.5" />
              </span>
              <span className="text-[11.5px] font-semibold">Contributors</span>
            </motion.div>
          )}
          {step >= 3 && (
            <motion.div
              key="node"
              initial={{ opacity: 0, scale: 0.92 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ type: "spring", stiffness: 420, damping: 26 }}
              className={cn("absolute flex items-center gap-2 rounded-[13px] bg-white border pl-2 pr-2.5 transition-[border-color,box-shadow] duration-300", step === 4 ? "border-[#FF571A] shadow-[0_0_0_3px_rgba(255,87,26,0.15)]" : "border-[#E8E8E5] shadow-[0_6px_20px_-14px_rgba(17,17,17,0.3)]")}
              style={{ left: NEW.x, top: NEW.y, width: 160, height: 44 }}
            >
              <span className="absolute -left-[5px] top-1/2 -translate-y-1/2 size-[9px] rounded-full bg-white border-2 border-[#FF571A]" />
              <span className="size-7 rounded-[8px] border border-[#E8E8E5] flex items-center justify-center text-[#FF571A]">
                <UsersRound className="size-3.5" />
              </span>
              <span className="text-[11.5px] font-semibold flex-1">Contributors</span>
              {step >= 5 && (
                <motion.span initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="mono text-[11.5px] font-semibold">
                  15%
                </motion.span>
              )}
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {step >= 5 && (
            <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="absolute left-[18px] bottom-[18px] inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full bg-[#E8F6EF] text-[#169B62] text-[11px] font-medium">
              <CircleCheck className="size-3.5" /> Contributors connected · splits still total 100%
            </motion.div>
          )}
        </AnimatePresence>

        {/* cursor */}
        {!reduce && (
          <motion.div className="absolute z-20 pointer-events-none" animate={{ left: cursor.x, top: cursor.y }} transition={{ duration: step === 2 ? 1 : step === 4 ? 1 : 0.8, ease: EASE }}>
            <MousePointer2 className="size-[18px] fill-[#111] text-white drop-shadow-[0_2px_4px_rgba(0,0,0,0.3)]" strokeWidth={1.5} />
          </motion.div>
        )}
      </Scaled>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 2 — rules panel                                                      */
/* ------------------------------------------------------------------ */

function RulesPanel() {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { amount: 0.4 });
  const reduce = useReducedMotion();
  const [balance, setBalance] = useState(142);
  const [manual, setManual] = useState(false);

  useEffect(() => {
    if (!inView || manual || reduce) return;
    let target = 64;
    const id = window.setInterval(() => {
      setBalance((b) => {
        const next = b + (target - b) * 0.08;
        if (Math.abs(next - target) < 0.6) target = target < 100 ? 148 : 64;
        return next;
      });
    }, 60);
    return () => clearInterval(id);
  }, [inView, manual, reduce]);

  const low = balance < 100;
  const share = low ? 60 : 20;
  const rows = [
    { k: "IF", body: (
      <>
        Treasury balance <span className="text-[#737373]">&lt;</span> <span className="mono">100 SOL</span>
      </>
    ), on: true },
    { k: "THEN", body: (
      <>
        Route <span className="mono">60%</span> to treasury
      </>
    ), on: low },
    { k: "ELSE", body: (
      <>
        Route <span className="mono">20%</span> to treasury
      </>
    ), on: !low },
  ];

  return (
    <div ref={ref} className={cn(panel, "p-5 sm:p-6")}>
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <span className="size-9 rounded-[11px] bg-[#FFF6E3] text-[#C27A00] flex items-center justify-center">
            <GitBranch className="size-4" />
          </span>
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[#C27A00]">Logic</div>
            <div className="text-[14px] font-semibold">Treasury guardrail</div>
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 h-6 px-2 rounded-full border border-[#E8E8E5] text-[10.5px] font-medium text-[#737373]">
          <span className="size-1.5 rounded-full bg-[#169B62] pulse-dot" /> Simulated
        </span>
      </div>

      <div className="mt-5 space-y-2">
        {rows.map((r) => (
          <div key={r.k} className={cn("flex items-center gap-3 rounded-[14px] border px-3.5 h-12 transition-all duration-500", r.on ? (r.k === "IF" ? "border-[#E8E8E5] bg-[#FAF9F6]" : "border-[#FF571A]/40 bg-[#FFF1EA]") : "border-[#EFEFEC] bg-white opacity-55")}>
            <span className={cn("mono text-[11px] font-semibold w-11 tracking-[0.06em]", r.on && r.k !== "IF" ? "text-[#D93A0A]" : "text-[#737373]")}>{r.k}</span>
            <span className="text-[14px] text-[#111]">{r.body}</span>
            {r.on && r.k !== "IF" && <CircleCheck className="ml-auto size-4 text-[#FF571A]" />}
          </div>
        ))}
      </div>

      <div className="mt-6">
        <div className="flex items-baseline justify-between">
          <label htmlFor="treasury-balance" className="text-[12.5px] text-[#737373]">
            Treasury balance
          </label>
          <span className={cn("mono text-[22px] font-semibold tracking-[-0.03em] transition-colors", low ? "text-[#D93A0A]" : "text-[#111]")}>{fmt(balance, 1)} SOL</span>
        </div>
        <div className="relative mt-3">
          <input
            id="treasury-balance"
            type="range"
            min={0}
            max={200}
            step={1}
            value={balance}
            onChange={(e) => {
              setManual(true);
              setBalance(+e.target.value);
            }}
            className="landing-range w-full"
            style={{ ["--v" as string]: `${balance / 2}%` }}
          />
          <span className="absolute top-[14px] left-1/2 -translate-x-1/2 flex flex-col items-center text-[10px] text-[#A3A3A0] pointer-events-none">
            <span className="w-px h-2 bg-[#cfcfca]" />
            100 SOL
          </span>
        </div>
      </div>

      <div className="mt-8">
        <div className="flex items-center justify-between text-[12px] text-[#737373]">
          <span>Next distribution of 10 SOL</span>
          {manual && (
            <button className="press text-[#D93A0A] font-medium inline-flex items-center gap-1" onClick={() => setManual(false)}>
              <Play className="size-3" /> Resume demo
            </button>
          )}
        </div>
        <div className="mt-2.5 flex h-10 rounded-[12px] overflow-hidden border border-[#EFEFEC]">
          <motion.div className="h-full flex items-center px-3 text-white text-[12px] font-semibold whitespace-nowrap btn-molten" animate={{ width: `${share}%` }} transition={{ type: "spring", stiffness: 140, damping: 22 }}>
            Treasury · {fmt(share / 10, 1)} SOL
          </motion.div>
          <div className="flex-1 h-full flex items-center justify-end px-3 text-[12px] font-medium text-[#3a3a3a] bg-[#F5F5F3] whitespace-nowrap">Other outputs · {fmt((100 - share) / 10, 1)} SOL</div>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 3 — public transparency preview                                      */
/* ------------------------------------------------------------------ */

const ALLOC = [
  { label: "Development", pct: 40, color: "#FF571A", addr: "DvLp…8kQe" },
  { label: "Treasury", pct: 25, color: "#FF782D", addr: "SqdT…r3Mx" },
  { label: "Liquidity", pct: 20, color: "#FFAB52", addr: "MtrA…L9pD" },
  { label: "Community", pct: 15, color: "#8F271B", addr: "CmVt…2hWn" },
];
const HISTORY = [
  { label: "Development", amt: 4.99, ago: "2m" },
  { label: "Treasury", amt: 3.12, ago: "2m" },
  { label: "Liquidity", amt: 2.5, ago: "2m" },
  { label: "Community", amt: 1.87, ago: "2m" },
  { label: "Development", amt: 6.62, ago: "3h" },
];

function PublicPreview() {
  return (
    <div className={cn(panel, "p-5 sm:p-6")}>
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <LogoMark size={34} />
          <div>
            <div className="text-[14px] font-semibold">Example project</div>
            <div className="text-[11.5px] text-[#737373]">Public revenue page</div>
          </div>
        </div>
        <span className="inline-flex items-center h-6 px-2.5 rounded-full bg-[#FFF6E3] text-[#C27A00] text-[10.5px] font-semibold uppercase tracking-[0.06em]">Illustrative</span>
      </div>

      <div className="mt-5 grid grid-cols-3 gap-2">
        {[
          { k: "Received", v: "1,284.72" },
          { k: "Distributed", v: "1,000.00" },
          { k: "In vault", v: "284.72" },
        ].map((s) => (
          <div key={s.k} className="rounded-[14px] bg-[#FAF9F6] border border-[#EFEFEC] p-3">
            <div className="text-[11px] text-[#737373]">{s.k}</div>
            <div className="mono text-[15px] font-semibold tracking-[-0.03em] mt-1">
              {s.v} <span className="text-[10.5px] text-[#737373] font-medium">SOL</span>
            </div>
          </div>
        ))}
      </div>

      <div className="mt-5">
        <div className="flex h-2.5 rounded-full overflow-hidden gap-[2px]">
          {ALLOC.map((a) => (
            <motion.span key={a.label} initial={{ width: 0 }} whileInView={{ width: `${a.pct}%` }} viewport={{ once: true }} transition={{ duration: 1.1, ease: EASE }} style={{ background: a.color }} />
          ))}
        </div>
        <div className="mt-3 divide-y divide-[#F1F1EE]">
          {ALLOC.map((a) => (
            <div key={a.label} className="flex items-center gap-2.5 h-9 text-[12.5px]">
              <span className="size-2 rounded-full" style={{ background: a.color }} />
              <span className="font-medium">{a.label}</span>
              <span className="mono text-[11px] text-[#A3A3A0]">{a.addr}</span>
              {a.label === "Development" && (
                <span className="inline-flex items-center gap-1 text-[10.5px] text-[#D93A0A] font-medium">
                  <Lock className="size-3" /> locked 180d
                </span>
              )}
              <span className="ml-auto mono font-semibold">{a.pct}%</span>
            </div>
          ))}
        </div>
      </div>

      <div className="mt-4 rounded-[16px] border border-[#EFEFEC] overflow-hidden">
        <div className="px-3.5 h-9 flex items-center justify-between bg-[#FAF9F6] text-[11px] font-medium text-[#737373] uppercase tracking-[0.06em]">
          <span>Distribution history</span>
          <span>Example data</span>
        </div>
        {HISTORY.map((h, i) => (
          <motion.div key={i} initial={{ opacity: 0, x: -8 }} whileInView={{ opacity: 1, x: 0 }} viewport={{ once: true }} transition={{ delay: 0.2 + i * 0.07, duration: 0.5 }} className="flex items-center gap-2.5 px-3.5 h-10 text-[12.5px] border-t border-[#F1F1EE]">
            <Coins className="size-3.5 text-[#FF571A]" />
            <span>{h.label}</span>
            <span className="text-[#A3A3A0] text-[11.5px]">{h.ago} ago</span>
            <span className="ml-auto mono font-medium">−{fmt(h.amt)} SOL</span>
          </motion.div>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */

function Showcase({ id, n, title, body, children, flip, extra }: { id?: string; n: string; title: string; body: string; children: React.ReactNode; flip?: boolean; extra?: React.ReactNode }) {
  return (
    <div id={id} className="grid lg:grid-cols-12 gap-10 lg:gap-16 items-center scroll-mt-28">
      <Reveal className={cn("lg:col-span-5", flip && "lg:order-2")}>
        <div className="mono text-[11.5px] tracking-[0.14em] text-[#A3A3A0]">{n}</div>
        <h3 className="mt-4 text-[clamp(32px,3.4vw,48px)] font-semibold tracking-[-0.04em] leading-[1.02] text-[#090B0E]">{title}</h3>
        <p className="mt-4 text-[17px] leading-[1.6] text-[#4a4a48] max-w-[440px]">{body}</p>
        {extra}
      </Reveal>
      <Reveal className={cn("lg:col-span-7", flip && "lg:order-1")} delay={0.08}>
        {children}
      </Reveal>
    </div>
  );
}

export function Features() {
  return (
    <section id="how" data-nav="light" className="relative bg-[#FAF9F6] pt-28 sm:pt-40 pb-28 sm:pb-40 scroll-mt-10">
      <div className="mx-auto max-w-[1180px] px-5 sm:px-8">
        <Reveal>
          <div className="mono text-[11.5px] tracking-[0.14em] text-[#D93A0A]">02 / HOW IT WORKS</div>
          <h2 className="mt-4 text-[clamp(48px,7vw,104px)] font-semibold tracking-[-0.055em] leading-[0.92] text-[#090B0E]">
            Your fees.
            <br />
            <span className="text-[#A3A3A0]">Your rules.</span>
          </h2>
        </Reveal>
        <div className="mt-20 sm:mt-28 space-y-28 sm:space-y-40">
          <Showcase n="Design" title="Design your flow." body="Connect wallets, configure splits and build custom revenue workflows with a visual editor.">
            <MiniStudio />
          </Showcase>
          <Showcase n="Rules" title="Set the rules." body="Configure thresholds, schedules and conditional logic for how your revenue moves." flip>
            <RulesPanel />
          </Showcase>
          <Showcase
            id="transparency"
            n="Transparency"
            title="Show where it goes."
            body="Give your community a clear view of revenue allocations, distribution history and onchain activity."
            extra={
              <Link href="/project/feeos" className="press group mt-7 inline-flex items-center gap-1.5 h-11 pl-5 pr-4 rounded-full bg-[#111] text-white text-[14px] font-medium hover:bg-black">
                Explore a sample project
                <ArrowUpRight className="size-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </Link>
            }
          >
            <PublicPreview />
          </Showcase>
        </div>
      </div>
    </section>
  );
}
