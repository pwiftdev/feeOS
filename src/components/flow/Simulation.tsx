"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import { Play, RotateCcw, X, CircleCheck, ArrowRight, TriangleExclamationPoint, ArrowLeftRight, Fuel, Info, Square } from "lucide-react";
import type { SimOutput } from "@/lib/engine";
import { Button, Field, Input, Modal } from "../ui";
import { cn, fmt, SOL_PRICE, usd } from "@/lib/format";
import type { Recipient } from "@/lib/types";

export function SimModal({ open, onClose, onRun, vaultBalance, treasuryBalance, workflowName }: { open: boolean; onClose: () => void; onRun: (amount: number) => void; vaultBalance: number; treasuryBalance: number; workflowName: string }) {
  const [amount, setAmount] = useState("100");
  const n = parseFloat(amount);
  const valid = Number.isFinite(n) && n > 0 && n <= 1_000_000;
  return (
    <Modal
      open={open}
      onClose={onClose}
      width={460}
      title="Simulate distribution"
      subtitle={`Preview how ${workflowName} routes incoming revenue. Nothing is sent onchain.`}
      icon={
        <span className="glass-orange size-10 rounded-[12px] flex items-center justify-center text-white">
          <Play className="size-4 relative z-[1] fill-current" />
        </span>
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!valid} onClick={() => onRun(n)}>
            <Play className="size-3.5 fill-current" /> Run simulation
          </Button>
        </>
      }
    >
      <Field label="Incoming revenue">
        <Input
          autoFocus
          type="number"
          mono
          value={amount}
          min={0}
          onChange={(e) => setAmount(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && valid && onRun(n)}
          suffix="SOL"
          className="h-12 text-[18px] [&_input]:text-[18px]"
          invalid={!valid && amount !== ""}
        />
      </Field>
      <div className="flex gap-1.5 mt-2.5">
        {[10, 100, 250, 1000].map((v) => (
          <button key={v} onClick={() => setAmount(String(v))} className={cn("press h-7 px-2.5 rounded-[8px] border text-[12px] mono", n === v ? "border-orange bg-orange-soft text-orange-deep" : "border-line text-fg-2 hover:bg-hover")}>
            {v} SOL
          </button>
        ))}
        <button onClick={() => setAmount(String(+vaultBalance.toFixed(2)))} className="press h-7 px-2.5 rounded-[8px] border border-line text-[12px] text-fg-2 hover:bg-hover">
          Vault balance
        </button>
      </div>
      <div className="mt-4 rounded-[14px] bg-surface-2 border border-line p-3.5 text-[12.5px] space-y-1.5">
        <div className="text-[11px] font-semibold uppercase tracking-[0.07em] text-faint mb-1">Assumptions</div>
        <div className="flex justify-between"><span className="text-muted">SOL price</span><span className="mono">{usd(SOL_PRICE)}</span></div>
        <div className="flex justify-between"><span className="text-muted">Treasury balance (for conditions)</span><span className="mono">{fmt(treasuryBalance)} SOL</span></div>
        <div className="flex justify-between"><span className="text-muted">Swap routing</span><span>Jupiter · est. impact</span></div>
        <div className="flex justify-between"><span className="text-muted">Network fee</span><span className="mono">~0.000025 SOL / tx</span></div>
      </div>
    </Modal>
  );
}

export function SimStatus({ step, total, label, amount, onStop }: { step: number; total: number; label: string; amount: number; onStop: () => void }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: -12, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -12 }}
      className="absolute top-4 left-1/2 -translate-x-1/2 z-30 glass rounded-full shadow-md pl-2 pr-1.5 py-1.5 flex items-center gap-3"
    >
      <span className="glass-orange size-7 rounded-full flex items-center justify-center">
        <span className="relative z-[1] size-2 rounded-full bg-white pulse-dot" />
      </span>
      <div className="text-[12.5px]">
        <span className="font-semibold">Simulating {fmt(amount)} SOL</span>
        <span className="text-muted"> · Step {Math.min(step + 1, total)} of {total} · {label}</span>
      </div>
      <div className="w-24 h-1 rounded-full bg-sunken overflow-hidden">
        <motion.div className="h-full bg-orange" animate={{ width: `${((step + 1) / total) * 100}%` }} transition={{ duration: 0.4 }} />
      </div>
      <button onClick={onStop} className="press size-7 rounded-full flex items-center justify-center text-muted hover:text-fg hover:bg-hover" aria-label="Stop simulation">
        <Square className="size-3 fill-current" />
      </button>
    </motion.div>
  );
}

export function SimResults({
  out,
  amount,
  labelFor,
  recipients,
  vaultBalance,
  canApply,
  applyNote,
  onApply,
  onRerun,
  onClose,
}: {
  out: SimOutput;
  amount: number;
  labelFor: (id: string) => string;
  recipients: Recipient[];
  vaultBalance: number;
  canApply: boolean;
  applyNote?: string;
  onApply: () => void;
  onRerun: () => void;
  onClose: () => void;
}) {
  const delivered = out.results.reduce((a, r) => a + r.solEquivalent, 0);
  const heldTotal = out.held.reduce((a, h) => a + h.amount, 0);
  const ok = out.warnings.length === 0 && heldTotal < 0.0001;
  return (
    <motion.aside
      initial={{ x: 24, opacity: 0 }}
      animate={{ x: 0, opacity: 1 }}
      exit={{ x: 24, opacity: 0 }}
      transition={{ type: "spring", stiffness: 420, damping: 38 }}
      className="absolute top-4 right-4 bottom-4 z-20 w-[372px] max-w-[calc(100%-32px)] bg-surface border border-line rounded-[20px] shadow-lg flex flex-col overflow-hidden"
    >
      <div className="relative px-5 pt-5 pb-4 border-b border-line overflow-hidden">
        <div className="absolute inset-0 pointer-events-none" style={{ background: ok ? "radial-gradient(90% 80% at 0% 0%, rgba(22,155,98,0.10), transparent 70%)" : "radial-gradient(90% 80% at 0% 0%, rgba(194,122,0,0.12), transparent 70%)" }} />
        <button onClick={onClose} className="absolute top-3.5 right-3.5 p-1.5 rounded-lg text-muted hover:text-fg hover:bg-hover" aria-label="Close results">
          <X className="size-4" />
        </button>
        <motion.div initial={{ scale: 0, rotate: -30 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: "spring", stiffness: 380, damping: 14, delay: 0.05 }} className={cn("relative size-11 rounded-full flex items-center justify-center", ok ? "bg-pos text-white" : "bg-warn text-white")}>
          {ok ? <CircleCheck className="size-6" /> : <TriangleExclamationPoint className="size-5" />}
          {ok && <motion.span className="absolute inset-0 rounded-full border-2 border-pos" initial={{ scale: 1, opacity: 0.6 }} animate={{ scale: 1.8, opacity: 0 }} transition={{ duration: 0.9, delay: 0.15 }} />}
        </motion.div>
        <div className="relative mt-3 text-[17px] font-semibold tracking-[-0.02em]">{ok ? "Simulation successful" : "Simulation completed with warnings"}</div>
        <div className="relative text-[12.5px] text-muted mt-0.5">
          {fmt(amount)} SOL routed to {out.results.length} destinations in {out.txCount} simulated transactions
        </div>
      </div>
      <div className="flex-1 overflow-y-auto">
        <div className="px-5 py-4">
          <div className="text-[11px] font-semibold uppercase tracking-[0.07em] text-faint mb-2.5">Execution results</div>
          <div className="space-y-1">
            {out.results.map((r, i) => (
              <motion.div
                key={r.nodeId}
                initial={{ opacity: 0, x: 8 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: 0.1 + i * 0.06 }}
                className="flex items-center gap-3 py-2 border-b border-line last:border-0"
              >
                <span className="size-6 rounded-full bg-pos-soft text-pos flex items-center justify-center shrink-0">
                  <CircleCheck className="size-3.5" />
                </span>
                <div className="flex-1 min-w-0">
                  <div className="text-[13px] font-medium truncate">{r.label}</div>
                  <div className="text-[11.5px] text-muted">{fmt((r.solEquivalent / amount) * 100, 1)}% of revenue{r.token !== "SOL" && ` · converted to ${r.token}`}</div>
                </div>
                <div className="text-right">
                  <div className="mono text-[13.5px] font-semibold">
                    {fmt(r.amount, 2)} <span className="text-muted font-normal">{r.token}</span>
                  </div>
                  {r.token !== "SOL" && <div className="mono text-[11px] text-faint">≈ {fmt(r.solEquivalent, 2)} SOL</div>}
                </div>
              </motion.div>
            ))}
          </div>
        </div>

        {out.swaps.length > 0 && (
          <div className="px-5 pb-4">
            <div className="text-[11px] font-semibold uppercase tracking-[0.07em] text-faint mb-2.5">Conversions</div>
            {out.swaps.map((s, i) => (
              <div key={i} className="rounded-[12px] border border-line bg-surface-2 p-3 text-[12.5px]">
                <div className="flex items-center gap-2 font-medium">
                  <ArrowLeftRight className="size-3.5 text-info" />
                  <span className="mono">{fmt(s.amountIn, 2)} {s.from}</span>
                  <ArrowRight className="size-3 text-faint" />
                  <span className="mono">{fmt(s.amountOut, 2)} {s.to}</span>
                </div>
                <div className="mt-1.5 grid grid-cols-2 gap-y-1 text-muted">
                  <span>Rate</span>
                  <span className="text-right mono text-fg-2">{s.from === "SOL" && s.to === "USDC" ? `1 SOL = ${fmt(s.rate)} USDC` : `×${fmt(s.rate, 4)}`}</span>
                  <span>Price impact (est.)</span>
                  <span className="text-right mono text-fg-2">{fmt(s.impact, 2)}%</span>
                  <span>Route</span>
                  <span className="text-right text-fg-2">Jupiter (simulated)</span>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="px-5 pb-4">
          <div className="text-[11px] font-semibold uppercase tracking-[0.07em] text-faint mb-2.5">Costs</div>
          <div className="rounded-[12px] border border-line p-3 text-[12.5px] space-y-1.5">
            <div className="flex justify-between">
              <span className="text-muted flex items-center gap-1.5"><Fuel className="size-3.5" /> Estimated network fees</span>
              <span className="mono">{fmt(out.networkFees, 6)} SOL</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted">feeOS protocol fee</span>
              <span className="mono">0.00 SOL <span className="text-faint">(demo)</span></span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted">Held in vault</span>
              <span className={cn("mono", heldTotal > 0 ? "text-warn" : "")}>{fmt(heldTotal, 2)} SOL</span>
            </div>
          </div>
        </div>

        {(out.held.length > 0 || out.warnings.length > 0) && (
          <div className="px-5 pb-4 space-y-1.5">
            {[...out.warnings, ...out.held.map((h) => `${fmt(h.amount, 2)} SOL held — ${h.reason}`)].map((w, i) => (
              <div key={i} className="flex gap-2 rounded-[10px] bg-warn-soft border border-warn/20 px-2.5 py-2 text-[12px] text-fg-2">
                <TriangleExclamationPoint className="size-3.5 text-warn shrink-0 mt-0.5" /> {w}
              </div>
            ))}
          </div>
        )}

        <div className="px-5 pb-5">
          <div className="text-[11px] font-semibold uppercase tracking-[0.07em] text-faint mb-2.5">Projected balances</div>
          <div className="rounded-[12px] border border-line divide-y divide-line text-[12.5px]">
            <div className="flex items-center justify-between px-3 py-2">
              <span className="text-muted">feeOS Vault</span>
              <span className="mono">
                {fmt(vaultBalance + amount)} <ArrowRight className="inline size-3 text-faint" /> <span className="text-fg font-medium">{fmt(vaultBalance + amount - delivered)}</span>
              </span>
            </div>
            {out.results
              .filter((r) => r.recipientId)
              .map((r) => {
                const rec = recipients.find((x) => x.id === r.recipientId);
                if (!rec) return null;
                return (
                  <div key={r.nodeId} className="flex items-center justify-between px-3 py-2">
                    <span className="text-muted truncate">{rec.name}</span>
                    <span className="mono">
                      {fmt(rec.totalReceived)} <ArrowRight className="inline size-3 text-faint" /> <span className="text-pos font-medium">{fmt(rec.totalReceived + r.solEquivalent)}</span>
                    </span>
                  </div>
                );
              })}
          </div>
          <p className="flex gap-1.5 mt-3 text-[11.5px] text-faint leading-relaxed">
            <Info className="size-3.5 shrink-0 mt-px" /> Simulated outcome. Real execution depends on onchain prices, liquidity and network conditions.
          </p>
        </div>
      </div>
      <div className="border-t border-line p-3 bg-surface-2 space-y-2">
        {applyNote && <div className="text-[11.5px] text-muted px-1">{applyNote}</div>}
        <div className="flex items-center gap-2">
          <Button size="sm" onClick={onRerun}>
            <RotateCcw className="size-3.5" /> Run again
          </Button>
          <div className="flex-1" />
          <Button size="sm" variant="primary" disabled={!canApply} onClick={onApply}>
            Execute on demo ledger
          </Button>
        </div>
      </div>
      <span className="sr-only">{labelFor("")}</span>
    </motion.aside>
  );
}
