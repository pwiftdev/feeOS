"use client";

import { useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowUpRight, Plus } from "lucide-react";
import { LogoMark } from "@/components/ui";
import { RiverCanvas, RiverFallback } from "./river/RiverCanvas";
import { ContractAddress } from "./ContractAddress";
import { useNear } from "./useNear";
import { cn } from "@/lib/format";

const EASE = [0.22, 1, 0.36, 1] as const;

/* ------------------------------------------------------------------ */
/* Ecosystem                                                            */
/* ------------------------------------------------------------------ */

// "live" means feeOS builds real mainnet transactions with it today; "planned" is not built yet.
// No partnership is implied either way.
const INTEGRATIONS = [
  { key: "pumpfun", name: "Pump.fun", mono: "P", color: "#3aa86b" },
  { key: "pumpswap", name: "PumpSwap", mono: "P", color: "#1d7a4c" },
  { key: "jupiter", name: "Jupiter", mono: "J", color: "#1fa37a" },
  { key: "bags", name: "Bags", mono: "B", color: "#7a5af5" },
  { key: "meteora", name: "Meteora", mono: "M", color: "#e8562a" },
  { key: "raydium", name: "Raydium", mono: "R", color: "#5a4bd6" },
  { key: "squads", name: "Squads", mono: "S", color: "#111111" },
  { key: "streamflow", name: "Streamflow", mono: "S", color: "#2c6be0" },
] as const;

const ECO: { key: string; role: string; status: "demo" | "planned"; angle: number }[] = [
  { key: "pumpfun", role: "Creator fee claims", status: "demo", angle: 200 },
  { key: "pumpswap", role: "Buybacks & liquidity", status: "demo", angle: 160 },
  { key: "jupiter", role: "USDC swaps", status: "demo", angle: 240 },
  { key: "bags", role: "Creator royalties", status: "planned", angle: 300 },
  { key: "meteora", role: "Liquidity", status: "planned", angle: 340 },
  { key: "raydium", role: "Liquidity", status: "planned", angle: 20 },
  { key: "squads", role: "Multisig treasury", status: "planned", angle: 60 },
  { key: "streamflow", role: "Vesting streams", status: "planned", angle: 120 },
];

function Tile({ k, role, status, className }: { k: string; role: string; status: "demo" | "planned"; className?: string }) {
  const it = INTEGRATIONS.find((i) => i.key === k)!;
  return (
    <div className={cn("flex items-center gap-3 rounded-[18px] bg-white border border-[#E8E8E5] pl-2.5 pr-4 h-[62px] shadow-[0_1px_2px_rgba(17,17,17,0.04),0_16px_40px_-24px_rgba(17,17,17,0.3)]", status === "planned" && "border-dashed bg-white/60", className)}>
      <span className="size-10 rounded-[12px] flex items-center justify-center text-white text-[15px] font-semibold shrink-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.25)]" style={{ background: it.color, opacity: status === "planned" ? 0.55 : 1 }}>
        {it.mono}
      </span>
      <div className="min-w-0">
        <div className="text-[14px] font-semibold tracking-[-0.01em] text-[#111]">{it.name}</div>
        <div className="text-[11.5px] text-[#737373] flex items-center gap-1.5 whitespace-nowrap">
          <span className={cn("size-1.5 rounded-full", status === "demo" ? "bg-[#FF571A]" : "bg-[#C9C9C4]")} />
          {role}
          {status === "planned" && <span className="text-[#A3A3A0]">· Planned</span>}
        </div>
      </div>
    </div>
  );
}

export function Ecosystem() {
  const W = 1080;
  const H = 560;
  const cx = W / 2;
  const cy = H / 2;
  const rx = 430;
  const ry = 220;
  const pos = (a: number) => ({ x: Math.round(cx + Math.cos((a * Math.PI) / 180) * rx), y: Math.round(cy + Math.sin((a * Math.PI) / 180) * ry) });
  return (
    <section id="ecosystem" data-nav="light" className="relative bg-white py-28 sm:py-40 overflow-hidden">
      <div className="mx-auto max-w-[1180px] px-5 sm:px-8">
        <motion.div initial={{ opacity: 0, y: 24 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ duration: 0.9, ease: EASE }} className="text-center">
          <div className="mono text-[11.5px] tracking-[0.14em] text-[#D93A0A]">03 / ECOSYSTEM</div>
          <h2 className="mt-4 text-[clamp(40px,5.4vw,76px)] font-semibold tracking-[-0.05em] leading-[0.98] text-[#090B0E]">
            Built for the
            <br />
            Solana ecosystem.
          </h2>
        </motion.div>

        {/* orbit (desktop) */}
        <div className="hidden lg:block relative mx-auto mt-16" style={{ width: W, height: H }}>
          <svg className="absolute inset-0" width={W} height={H} aria-hidden>
            <ellipse cx={cx} cy={cy} rx={rx} ry={ry} fill="none" stroke="#EFEFEC" strokeDasharray="2 6" />
            <ellipse cx={cx} cy={cy} rx={rx * 0.55} ry={ry * 0.55} fill="none" stroke="#F3F2EF" />
            {ECO.map((e) => {
              const p = pos(e.angle);
              const mx = (cx + p.x) / 2;
              const d = `M${cx},${cy} C${mx},${cy} ${mx},${p.y} ${p.x},${p.y}`;
              return (
                <g key={e.key}>
                  <motion.path d={d} fill="none" stroke={e.status === "demo" ? "#FF571A" : "#D5D5D0"} strokeOpacity={e.status === "demo" ? 0.55 : 1} strokeWidth={1.4} strokeDasharray={e.status === "planned" ? "4 5" : undefined} initial={{ pathLength: 0 }} whileInView={{ pathLength: 1 }} viewport={{ once: true }} transition={{ duration: 1.4, ease: EASE, delay: 0.2 }} />
                  {e.status === "demo" && <path d={d} fill="none" stroke="#FFAB52" strokeWidth={1.6} strokeDasharray="2 18" className="flow-dash" />}
                </g>
              );
            })}
          </svg>
          <div className="absolute" style={{ left: cx - 64, top: cy - 64 }}>
            <div className="size-32 rounded-[36px] flex items-center justify-center bg-gradient-to-b from-white to-[#FAF9F6] border border-[#EFEFEC] shadow-[0_30px_80px_-30px_rgba(255,87,26,0.55),0_1px_2px_rgba(17,17,17,0.05)]">
              <LogoMark size={84} className="drop-shadow-[0_14px_24px_rgba(217,58,10,0.35)]" />
            </div>
          </div>
          {ECO.map((e, i) => {
            const p = pos(e.angle);
            return (
              <motion.div key={e.key} className="absolute" style={{ left: p.x, top: p.y }} initial={{ opacity: 0, scale: 0.9 }} whileInView={{ opacity: 1, scale: 1 }} viewport={{ once: true }} transition={{ duration: 0.6, delay: 0.3 + i * 0.06, ease: EASE }}>
                <Tile k={e.key} role={e.role} status={e.status} className="-translate-x-1/2 -translate-y-1/2 absolute w-max" />
              </motion.div>
            );
          })}
        </div>

        {/* grid (mobile / tablet) */}
        <div className="lg:hidden mt-12">
          <div className="flex justify-center mb-8">
            <div className="size-24 rounded-[28px] flex items-center justify-center bg-white border border-[#EFEFEC] shadow-[0_24px_60px_-28px_rgba(255,87,26,0.55)]">
              <LogoMark size={62} />
            </div>
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            {ECO.map((e) => (
              <Tile key={e.key} k={e.key} role={e.role} status={e.status} />
            ))}
          </div>
        </div>

        <div className="mt-12 flex flex-col items-center gap-3 text-center">
          <div className="flex flex-wrap justify-center gap-4 text-[12.5px] text-[#4a4a48]">
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-[#FF571A]" /> Used by feeOS on mainnet today
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-[#C9C9C4]" /> Planned
            </span>
          </div>
          <p className="text-[12.5px] text-[#A3A3A0] max-w-[560px]">Names refer to third-party Solana protocols that feeOS works with or plans to support. feeOS builds transactions against their public on-chain programs and APIs; this doesn’t imply a partnership.</p>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* FAQ                                                                  */
/* ------------------------------------------------------------------ */

const FAQS = [
  {
    q: "What is feeOS?",
    a: "feeOS routes Pump.fun creator fees. You choose where your coin's fees go, and each run claims them and splits them in transactions your own wallet signs: payouts to wallets, buyback and burn, USDC for a treasury, or liquidity for your PumpSwap pool.",
  },
  {
    q: "How does a run work?",
    a: "feeOS reads the creator fees waiting for your wallet on Solana, builds the transactions for your flow and shows you the exact split. You approve them in one wallet prompt. The claim goes first, and each later step is sent only after the one before it confirms.",
  },
  {
    q: "Which coins are supported?",
    a: "Pump.fun coins paired with SOL whose creator fees go straight to the creator wallet, both on the bonding curve and after graduation to PumpSwap. Coins that use Pump.fun fee sharing, cashback or holder rewards aren't supported yet. Liquidity needs a graduated coin.",
  },
  {
    q: "Can I change my flow?",
    a: "Yes, any time. Each saved change gets a new version number, and the next run uses the latest version.",
  },
  {
    q: "Who controls my funds?",
    a: "For manual runs and airdrops, you do: your wallet signs every transaction and feeOS never holds your funds. Permanent automation is different: fees pass through a project wallet whose key the feeOS server holds, encrypted, until the worker routes them out. feeOS never asks for your private key or seed phrase, and the software is not yet audited. See the Risk Disclosure.",
  },
  {
    q: "Can my community verify where fees go?",
    a: "Yes. The public explorer shows every coin's split and runs, and each step links to its transaction on Solscan.",
  },
  {
    q: "How much does feeOS cost?",
    a: "feeOS charges nothing. Your wallet pays Solana network fees and any token-account rent, usually a few thousandths of a SOL per run.",
  },
];

export function Faq() {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <section id="faq" data-nav="light" className="relative bg-[#FAF9F6] py-28 sm:py-40 scroll-mt-10">
      <div className="mx-auto max-w-[1180px] px-5 sm:px-8 grid lg:grid-cols-12 gap-12">
        <div className="lg:col-span-4">
          <div className="mono text-[11.5px] tracking-[0.14em] text-[#D93A0A]">04 / FAQ</div>
          <h2 className="mt-4 text-[clamp(40px,4.6vw,64px)] font-semibold tracking-[-0.05em] leading-[0.98] text-[#090B0E]">
            Questions,
            <br />
            answered.
          </h2>
        </div>
        <div className="lg:col-span-8 border-t border-[#E3E2DD]">
          {FAQS.map((f, i) => {
            const isOpen = open === i;
            return (
              <div key={f.q} className="border-b border-[#E3E2DD]">
                <h3>
                  <button onClick={() => setOpen(isOpen ? null : i)} aria-expanded={isOpen} aria-controls={`faq-${i}`} className="group w-full flex items-center justify-between gap-6 py-6 text-left">
                    <span className={cn("text-[clamp(18px,1.6vw,22px)] font-medium tracking-[-0.02em] transition-colors", isOpen ? "text-[#090B0E]" : "text-[#2a2a28] group-hover:text-[#090B0E]")}>{f.q}</span>
                    <span className={cn("size-9 shrink-0 rounded-full border flex items-center justify-center transition-all duration-300", isOpen ? "bg-[#111] border-[#111] text-white rotate-45" : "border-[#DCDCD8] text-[#3a3a3a] group-hover:border-[#111]")}>
                      <Plus className="size-4" />
                    </span>
                  </button>
                </h3>
                <AnimatePresence initial={false}>
                  {isOpen && (
                    <motion.div id={`faq-${i}`} role="region" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.35, ease: EASE }} className="overflow-hidden">
                      <p className="pb-7 pr-14 text-[16px] leading-[1.65] text-[#4a4a48] max-w-[680px]">{f.a}</p>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Final CTA                                                            */
/* ------------------------------------------------------------------ */

export function FinalCta() {
  const [ref, near] = useNear<HTMLElement>();
  return (
    <section ref={ref} id="start" data-nav="dark" className="relative h-svh min-h-[640px] overflow-hidden bg-[#07121D] text-white">
      <RiverFallback />
      {near && <RiverCanvas preset="cta" />}
      <div className="absolute inset-0 bg-gradient-to-b from-[#07121D]/70 via-transparent to-[#07121D]/30 pointer-events-none" />
      <div className="relative h-full flex flex-col items-center pt-[22vh] text-center px-5">
        <motion.h2 initial={{ opacity: 0, y: 30 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.5 }} transition={{ duration: 1, ease: EASE }} className="text-[clamp(52px,8.4vw,140px)] font-semibold tracking-[-0.055em] leading-[0.92]">
          Give your fees
          <br />
          <span className="text-flows">direction.</span>
        </motion.h2>
        <motion.div initial={{ opacity: 0, y: 16 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.5 }} transition={{ duration: 0.8, delay: 0.25, ease: EASE }} className="mt-10">
          <Link href="/app" className="btn-ivory press group inline-flex items-center gap-2 h-14 pl-7 pr-6 rounded-full text-[16px] font-semibold">
            Launch App
            <ArrowUpRight className="size-[18px] transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
          </Link>
          <div className="mt-5 flex justify-center"><ContractAddress /></div>
        </motion.div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Footer                                                               */
/* ------------------------------------------------------------------ */

type FLink = { label: string; href?: string };
const COLS: { title: string; links: FLink[] }[] = [
  { title: "Product", links: [{ label: "Launch App", href: "/app" }, { label: "Flow", href: "/flow" }, { label: "Explorer", href: "/explorer" }] },
  { title: "Resources", links: [{ label: "Documentation", href: "/docs" }, { label: "Roadmap", href: "/roadmap" }, { label: "FAQ", href: "#faq" }, { label: "GitHub" }] },
  { title: "Community", links: [{ label: "X" }, { label: "Telegram" }] },
  { title: "Legal", links: [{ label: "Terms", href: "/terms" }, { label: "Privacy", href: "/privacy" }, { label: "Risks", href: "/risk" }] },
];

export function Footer() {
  return (
    <footer data-nav="dark" className="relative bg-[#07121D] text-white overflow-hidden">
      <div className="mx-auto max-w-[1180px] px-5 sm:px-8 pt-20 pb-10 grid lg:grid-cols-12 gap-12">
        <div className="lg:col-span-4">
          <Link href="/" className="inline-flex items-center gap-2.5" aria-label="feeOS home">
            <LogoMark size={36} />
            <span className="text-[22px] font-semibold tracking-[-0.04em]">feeOS</span>
          </Link>
          <p className="mt-4 text-[15px] text-white/55">Turning fees into flows.</p>
          <ContractAddress className="mt-5" />
        </div>
        <div className="lg:col-span-8 grid grid-cols-2 sm:grid-cols-4 gap-8">
          {COLS.map((c) => (
            <div key={c.title}>
              <div className="text-[12px] uppercase tracking-[0.12em] text-white/40">{c.title}</div>
              <ul className="mt-4 space-y-3">
                {c.links.map((l) => (
                  <li key={l.label}>
                    {l.href ? (
                      <Link href={l.href} className="text-[14.5px] text-white/75 hover:text-white transition-colors">
                        {l.label}
                      </Link>
                    ) : (
                      <span className="text-[14.5px] text-white/35 inline-flex items-center gap-2" aria-label={`${l.label} — coming soon`}>
                        {l.label}
                        <span className="text-[10px] uppercase tracking-[0.08em] px-1.5 h-[18px] inline-flex items-center rounded-full border border-white/10 text-white/35">Soon</span>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
      <div className="mx-auto max-w-[1180px] px-5 sm:px-8 pb-6 flex flex-col sm:flex-row justify-between gap-2 text-[12.5px] text-white/35 border-t border-white/[0.06] pt-6">
        <span>© 2026 feeOS</span>
        <span>Not financial advice. Unaudited software. Use at your own risk.</span>
      </div>
      <div aria-hidden className="select-none pointer-events-none -mb-[0.2em] text-center font-semibold tracking-[-0.07em] leading-[0.8] text-[clamp(120px,30vw,460px)] footer-wordmark">
        feeOS
      </div>
    </footer>
  );
}
