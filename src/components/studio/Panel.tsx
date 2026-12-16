"use client";

import { createContext, useContext } from "react";
import { motion } from "framer-motion";
import { ArrowRight, CircleAlert, CircleCheck, ExternalLink, LoaderCircle, Trash2, X } from "lucide-react";
import { LEG_META } from "@/components/feeos/legs";
import { BLOCKERS, PRESETS, type FlowDraft } from "@/components/feeos/useFlowDraft";
import { pumpCoin, sol } from "@/lib/api";
import { cn, short } from "@/lib/format";
import { Badge, Button, Field, Input } from "../ui";
import { KIND_TONE, LEG_CATEGORY, type PreviewRow } from "./context";

export type NextStep = { label: string; run: () => void } | null;
export const NextStepCtx = createContext<NextStep>(null);

function Shell({ title, eyebrow, tone, onClose, children, footer }: { title: string; eyebrow: string; tone: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode }) {
  const next = useContext(NextStepCtx);
  return (
    <motion.aside
      initial={{ opacity: 0, x: 16 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 16 }}
      transition={{ type: "spring", stiffness: 420, damping: 36 }}
      className="absolute top-4 right-4 bottom-4 z-10 w-[360px] glass-panel rounded-[20px] shadow-md flex flex-col overflow-hidden"
    >
      <div className="flex items-start justify-between gap-3 px-5 pt-4 pb-3 border-b border-line">
        <div className="min-w-0">
          <div className="text-[10.5px] font-semibold uppercase tracking-[0.07em]" style={{ color: tone }}>{eyebrow}</div>
          <div className="text-[15px] font-semibold tracking-[-0.01em] truncate">{title}</div>
        </div>
        <button onClick={onClose} className="press p-1.5 -mr-1.5 rounded-lg text-faint hover:text-fg hover:bg-hover" aria-label="Close panel">
          <X className="size-4" />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">{children}</div>
      {footer && (
        <div className="px-5 py-3 border-t border-line flex items-center gap-2">
          {footer}
          {next && <Button variant="primary" className="ml-auto" onClick={next.run}>{next.label} <ArrowRight className="size-3.5" /></Button>}
        </div>
      )}
      {!footer && next && (
        <div className="px-5 py-3 border-t border-line">
          <Button variant="primary" className="w-full" onClick={next.run}>{next.label} <ArrowRight className="size-3.5" /></Button>
        </div>
      )}
    </motion.aside>
  );
}

function ShareInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const n = Math.min(100, Math.max(0, Number(value) || 0));
  return (
    <div className="flex items-center gap-3">
      <input
        type="range"
        min={0}
        max={100}
        step={1}
        value={n}
        onChange={(e) => onChange(e.target.value)}
        className="flex-1 accent-[#ff571a]"
        aria-label="Share"
      />
      <div className="w-[96px]">
        <Input value={value} onChange={(e) => onChange(e.target.value.replace(/[^0-9.]/g, ""))} suffix="%" inputMode="decimal" mono aria-label="Share in percent" />
      </div>
    </div>
  );
}

export function CoinPanel({ draft, onClose }: { draft: FlowDraft; onClose: () => void }) {
  const { coin } = draft;
  return (
    <Shell eyebrow="Source · Pump.fun" title="Creator fees" tone={KIND_TONE.source.fg} onClose={onClose}>
      <p className="text-[12.5px] leading-5 text-muted">
        Pump.fun pays creator fees for every coin your wallet created into one creator vault. Each run claims all of it and splits it with this flow.
      </p>
      <Field label="Coin mint address">
        <div className="flex gap-2">
          <Input
            mono
            autoFocus={!coin}
            value={draft.mint}
            onChange={(e) => draft.setMint(e.target.value)}
            onPaste={(e) => {
              const text = e.clipboardData.getData("text");
              if (!text.trim()) return;
              e.preventDefault();
              draft.setMint(text.trim());
              void draft.check(text);
            }}
            onKeyDown={(e) => e.key === "Enter" && void draft.check(draft.mint)}
            placeholder="Mint address or pump.fun link"
            aria-label="Coin mint address"
          />
          <Button onClick={() => void draft.check(draft.mint)} loading={draft.checking}>Check</Button>
        </div>
      </Field>
      {!coin && !draft.checking && !draft.coinError && (
        <p className="text-[12px] text-faint -mt-2">Find it on your coin&apos;s pump.fun page. Pasting checks it right away.</p>
      )}
      {draft.coinError && <p className="text-[12.5px] text-neg">{draft.coinError}</p>}
      {draft.checking && !coin && (
        <p className="flex items-center gap-2 text-[12.5px] text-muted"><LoaderCircle className="size-3.5 animate-spin" /> Reading Pump.fun accounts on Solana…</p>
      )}
      {coin && (
        <div className={cn("rounded-[14px] border p-3.5", coin.blocker ? "border-neg/30 bg-neg/5" : "border-line bg-surface")}>
          <div className="flex items-center gap-2">
            {coin.blocker ? <CircleAlert className="size-4 text-neg" /> : <CircleCheck className="size-4 text-pos" />}
            <span className="text-[14px] font-semibold truncate">{coin.coin.name || "Unnamed coin"}</span>
            {coin.coin.symbol && <span className="mono text-[12px] text-muted">${coin.coin.symbol}</span>}
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Badge tone={coin.coin.graduated ? "pos" : "orange"} dot>{coin.coin.graduated ? "On PumpSwap" : coin.coin.phase === "migrating" ? "Migrating" : "Bonding curve"}</Badge>
            <Badge>SOL pair</Badge>
          </div>
          <dl className="mt-3 space-y-1.5 text-[12.5px]">
            <div className="flex justify-between"><dt className="text-muted">Creator</dt><dd className="mono">{short(coin.coin.creator, 5, 5)}</dd></div>
            <div className="flex justify-between"><dt className="text-muted">Claimable now</dt><dd className="mono">{sol(coin.claimableLamports)}</dd></div>
          </dl>
          <a href={pumpCoin(coin.coin.mint)} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex items-center gap-1 text-[12px] text-orange hover:underline">
            View on pump.fun <ExternalLink className="size-3" />
          </a>
          {coin.blocker && <p className="mt-2 text-[12.5px] text-neg">{BLOCKERS[coin.blocker]}</p>}
        </div>
      )}

    </Shell>
  );
}

export function SplitPanel({ draft, onClose, colorOf, onSelect }: { draft: FlowDraft; onClose: () => void; colorOf: (id: string) => string; onSelect: (legId: string) => void }) {
  const total = draft.total / 100;
  return (
    <Shell eyebrow="Logic" title="Percentage split" tone={KIND_TONE.logic.fg} onClose={onClose}>
      <div className="flex h-2 rounded-full overflow-hidden bg-sunken">
        {draft.legs.map((l) => <span key={l.id} style={{ width: `${Math.max(0, Number(l.percent) || 0)}%`, background: colorOf(l.id) }} />)}
      </div>
      <div className="space-y-3">
        {draft.legs.map((l) => (
          <div key={l.id}>
            <button onClick={() => onSelect(l.id)} className="flex items-center gap-2 text-[12.5px] font-medium hover:text-orange">
              <span className="size-2 rounded-full" style={{ background: colorOf(l.id) }} />
              {l.label.trim() || LEG_META[l.type].name}
            </button>
            <div className="mt-1.5"><ShareInput value={l.percent} onChange={(v) => draft.update(l.id, { percent: v })} /></div>
          </div>
        ))}
      </div>
      <div className={cn("flex justify-between text-[12.5px] pt-3 border-t border-line", total > 100 ? "text-neg" : "text-muted")}>
        <span>Assigned · the rest stays with you</span>
        <span className="mono font-medium">{total.toLocaleString("en-US", { maximumFractionDigits: 2 })}%</span>
      </div>
      <div>
        <div className="text-[11px] font-semibold uppercase tracking-[0.07em] text-faint mb-2">Templates</div>
        <div className="flex flex-wrap gap-1.5">
          {PRESETS.map((p) => (
            <button key={p.id} title={p.note} onClick={() => draft.setLegs(p.legs())} className="press rounded-full border border-line px-3 h-8 text-[12px] hover:bg-hover">
              {p.name}
            </button>
          ))}
        </div>
      </div>
    </Shell>
  );
}

export function LegPanel({ draft, legId, row, claimKnown, onClose }: { draft: FlowDraft; legId: string; row?: PreviewRow; claimKnown: boolean; onClose: () => void }) {
  const leg = draft.legs.find((l) => l.id === legId);
  if (!leg) return null;
  const meta = LEG_META[leg.type];
  const cat = LEG_CATEGORY[leg.type];
  const needsAddress = leg.type === "wallet" || leg.type === "usdc";
  const issues = draft.issues.filter((i) => i.legId === legId);
  return (
    <Shell
      eyebrow={cat === "destination" ? "Destination" : "Action"}
      title={leg.label.trim() || meta.name}
      tone={KIND_TONE[cat].fg}
      onClose={onClose}
      footer={
        <Button variant="ghost" className="text-neg hover:bg-neg-soft" onClick={() => { draft.remove(legId); onClose(); }}>
          <Trash2 className="size-3.5" /> Remove
        </Button>
      }
    >
      <p className="text-[12.5px] leading-5 text-muted">{meta.blurb}</p>
      {leg.type === "holder_rewards" && (
        <p className="text-[12.5px] leading-5 text-muted">
          Pump may claim fees from other coins created by this wallet. This share goes to holders of the coin selected here. The run review shows the exact payouts before you sign.
        </p>
      )}
      <Field label="Share of each claim">
        <ShareInput value={leg.percent} onChange={(v) => draft.update(legId, { percent: v })} />
      </Field>
      {needsAddress && (
        <>
          <Field label="Name">
            <Input value={leg.label} maxLength={40} onChange={(e) => draft.update(legId, { label: e.target.value })} placeholder={leg.type === "usdc" ? "Treasury" : "Team"} />
          </Field>
          <Field label={leg.type === "usdc" ? "Wallet that receives USDC" : "Wallet address"}>
            <Input mono value={leg.address} onChange={(e) => draft.update(legId, { address: e.target.value.trim() })} placeholder="Solana wallet address" />
          </Field>
        </>
      )}
      {leg.type === "liquidity" && draft.coin && !draft.graduated && (
        <p className="rounded-[12px] bg-warn-soft text-warn text-[12.5px] px-3 py-2">Your coin is still on the bonding curve. This share stays in your wallet until the coin graduates to PumpSwap.</p>
      )}
      <div className="rounded-[14px] border border-line divide-y divide-line text-[12.5px]">
        <div className="flex justify-between px-3.5 py-2.5"><span className="text-muted">Next run</span><span className="mono">{claimKnown && row ? (row.skipped ? "kept in your wallet" : sol(row.lamports)) : "—"}</span></div>
        <div className="flex justify-between px-3.5 py-2.5"><span className="text-muted">Minimum per run</span><span className="mono">{sol(meta.min)}</span></div>
        <div className="flex justify-between px-3.5 py-2.5">
          <span className="text-muted">Executes via</span>
          <span>{leg.type === "usdc" ? "Jupiter" : leg.type === "wallet" || leg.type === "holder_rewards" ? "Claim transaction" : draft.graduated ? "PumpSwap" : "Pump.fun curve"}</span>
        </div>
      </div>
      {issues.map((i) => <p key={i.message} className="text-[12.5px] text-neg">{i.message}</p>)}
    </Shell>
  );
}

export function KeepPanel({ wallet, onClose }: { wallet: string | null; onClose: () => void }) {
  return (
    <Shell eyebrow="Your wallet" title="Stays with you" tone={KIND_TONE.destination.fg} onClose={onClose}>
      <p className="text-[12.5px] leading-5 text-muted">
        Any share you don&apos;t assign, rounding dust, and shares below their minimum stay in your creator wallet{wallet ? ` (${short(wallet, 5, 5)})` : ""}. Your wallet also pays Solana network fees and token-account rent for each run.
      </p>
    </Shell>
  );
}
