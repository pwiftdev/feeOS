"use client";

import { memo } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { AnimatePresence, motion } from "framer-motion";
import { CircleCheck, Coins, Copy, Split, Trash, TriangleExclamationPoint, Wallet } from "lucide-react";
import { LEG_META } from "@/components/feeos/legs";
import { sol } from "@/lib/api";
import { cn, short } from "@/lib/format";
import { Tooltip } from "../ui";
import { KIND_TONE, LEG_CATEGORY, useStudio, type SNode } from "./context";

function Glyph({ tone, children }: { tone: { fg: string; bg: string }; children: React.ReactNode }) {
  return (
    <span
      className="relative size-9 rounded-[11px] flex items-center justify-center shrink-0 [&>svg]:size-[17px] shadow-[inset_0_1px_0_rgba(255,255,255,0.6),inset_0_0_0_1px_rgba(0,0,0,0.04)]"
      style={{ color: tone.fg, background: `linear-gradient(160deg, var(--glyph-sheen) 0%, ${tone.bg} 55%), ${tone.bg}` }}
    >
      {children}
    </span>
  );
}

function SimChip({ show, lamports }: { show: boolean; lamports: bigint }) {
  return (
    <AnimatePresence>
      {show && lamports > 0n && (
        <motion.div
          initial={{ opacity: 0, y: -4, scale: 0.9 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0 }}
          transition={{ type: "spring", stiffness: 500, damping: 26 }}
          className="absolute -bottom-3.5 left-1/2 -translate-x-1/2 z-10 inline-flex items-center gap-1 h-6 px-2.5 rounded-full text-[11.5px] font-semibold mono text-white whitespace-nowrap shadow-[0_4px_12px_-2px_rgba(255,87,26,0.5)]"
          style={{ background: "linear-gradient(180deg,#ff7a1a,#ff571a)" }}
        >
          +{sol(lamports, 4)}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function Pulse({ on, radius = 21 }: { on: boolean; radius?: number }) {
  if (!on) return null;
  return (
    <motion.div
      className="absolute -inset-[6px] border-2 border-orange/60 pointer-events-none"
      style={{ borderRadius: radius }}
      animate={{ opacity: [0.4, 1, 0.4] }}
      transition={{ duration: 1, repeat: Infinity }}
    />
  );
}

function frame(selected: boolean, active: boolean) {
  return selected
    ? "border-orange shadow-[0_0_0_3px_rgba(255,87,26,0.15),var(--shadow-md)]"
    : active
      ? "border-orange shadow-[0_0_0_4px_rgba(255,87,26,0.18),0_12px_32px_-8px_rgba(255,87,26,0.45)]"
      : "border-line shadow-sm hover:border-line-strong hover:shadow-md";
}

export const SourceNode = memo(function SourceNode({ id, selected }: NodeProps<SNode>) {
  const ui = useStudio();
  const coin = ui.coin?.coin;
  const active = ui.sim?.stage === 0;
  const done = !!ui.sim && ui.sim.stage > 0;
  const dim = (ui.hoverIds && !ui.hoverIds.has(id)) || (ui.sim?.running && !active && !done);
  return (
    <div className={cn("group relative w-[250px] transition-opacity duration-200", dim && "opacity-35")}>
      <Pulse on={active} radius={25} />
      <div className={cn("relative rounded-[20px] overflow-hidden border bg-surface transition-[box-shadow,border-color] duration-200", selected ? frame(true, false) : active ? frame(false, true) : "border-orange/25 shadow-[0_10px_30px_-12px_rgba(255,87,26,0.35),var(--shadow-sm)]")}>
        <div className="absolute inset-0 pointer-events-none" style={{ background: "radial-gradient(100% 70% at 15% 0%, rgba(255,171,66,0.22), rgba(255,122,26,0.06) 45%, transparent 75%)" }} />
        <div className="relative p-4">
          <div className="flex items-start justify-between">
            <span className="glass-orange size-11 rounded-[13px] flex items-center justify-center text-white [&>svg]:size-5 [&>svg]:relative [&>svg]:z-[1]">
              <Coins />
            </span>
            <span className="inline-flex items-center gap-1 h-5 px-1.5 rounded-full bg-surface/80 border border-line text-[10.5px] font-medium text-muted">
              {done ? <CircleCheck className="size-3 text-pos" /> : <span className={cn("size-1.5 rounded-full", coin && !ui.coinIssue ? "bg-pos pulse-dot" : "bg-warn")} />}
              {coin ? (coin.graduated ? "PumpSwap" : "Bonding curve") : "No coin"}
            </span>
          </div>
          <div className="mt-3 text-[10.5px] font-semibold uppercase tracking-[0.07em]" style={{ color: KIND_TONE.source.fg }}>Source · Pump.fun</div>
          <div className="text-[14.5px] font-semibold tracking-[-0.02em] truncate">
            {coin ? <>{coin.name || short(coin.mint)} {coin.symbol && <span className="mono text-muted font-medium text-[12px]">${coin.symbol}</span>}</> : "Choose your coin"}
          </div>
          <div className="flex items-baseline justify-between mt-1.5">
            <span className="mono text-[18px] font-semibold tracking-[-0.03em]">{ui.claim !== null ? sol(ui.claim, 4).replace(" SOL", "") : "—"}</span>
            <span className="text-[11.5px] text-muted">{ui.sim ? "SOL · simulated" : "SOL claimable"}</span>
          </div>
          <div className="mt-2.5 pt-2.5 border-t border-line text-[11.5px] text-muted flex items-center justify-between gap-2">
            <span className="truncate">Creator vault · {ui.wallet ? short(ui.wallet) : "—"}</span>
            {ui.coinIssue && <TriangleExclamationPoint className="size-3.5 text-warn shrink-0" />}
          </div>
        </div>
        <Handle type="source" position={Position.Right} />
      </div>
    </div>
  );
});

export const SplitNode = memo(function SplitNode({ id, selected }: NodeProps<SNode>) {
  const ui = useStudio();
  const active = ui.sim?.stage === 1;
  const done = !!ui.sim && ui.sim.stage > 1;
  const dim = (ui.hoverIds && !ui.hoverIds.has(id)) || (ui.sim?.running && !active && !done);
  const over = ui.totalBps > 10_000;
  return (
    <div className={cn("group relative w-[250px] transition-opacity duration-200", dim && "opacity-35")}>
      <Pulse on={active} />
      <div className={cn("relative rounded-[16px] bg-surface border transition-[box-shadow,border-color] duration-200", frame(!!selected, active))}>
        <Handle type="target" position={Position.Left} />
        <div className="flex items-start gap-2.5 px-3.5 pt-3">
          <Glyph tone={KIND_TONE.logic}><Split strokeWidth={2} /></Glyph>
          <div className="flex-1 min-w-0">
            <div className="text-[10.5px] font-semibold uppercase tracking-[0.07em]" style={{ color: KIND_TONE.logic.fg }}>Logic</div>
            <div className="text-[13.5px] font-semibold tracking-[-0.01em] leading-snug">Percentage split</div>
          </div>
          {done ? <CircleCheck className="size-4 text-pos mt-0.5" /> : <span className={cn("size-2 rounded-full mt-1.5", over ? "bg-neg" : "bg-pos")} />}
        </div>
        <div className="pt-2 pb-2">
          <div className="mx-3.5 mb-2 flex h-1.5 rounded-full overflow-hidden bg-sunken">
            {ui.legs.map((l) => (
              <span key={l.id} style={{ width: `${Math.max(0, Number(l.percent) || 0)}%`, background: ui.legColor(l.id) }} />
            ))}
          </div>
          {ui.legs.map((l) => (
            <div key={l.id} className="relative flex items-center gap-2 h-[26px] px-3.5 text-[12.5px]">
              <span className="size-1.5 rounded-full shrink-0" style={{ background: ui.legColor(l.id) }} />
              <span className="flex-1 truncate text-fg-2">{l.label.trim() || LEG_META[l.type].name}</span>
              <span className="mono font-medium text-fg">{Number(l.percent) || 0}%</span>
              <Handle type="source" position={Position.Right} id={l.id} style={{ borderColor: ui.legColor(l.id) }} />
            </div>
          ))}
          <div className="relative flex items-center gap-2 h-[26px] px-3.5 text-[12.5px]">
            <span className="size-1.5 rounded-full shrink-0 bg-faint" />
            <span className="flex-1 truncate text-muted">Stays with you</span>
            <span className="mono font-medium text-muted">{(ui.keep.bps / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}%</span>
            <Handle type="source" position={Position.Right} id="keep" />
          </div>
          <div className={cn("mx-3.5 mt-1.5 pt-2 border-t border-line flex items-center justify-between text-[11.5px]", over ? "text-neg" : "text-muted")}>
            <span>Assigned</span>
            <span className="mono font-medium">{(ui.totalBps / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}%</span>
          </div>
        </div>
      </div>
    </div>
  );
});

export const LegNode = memo(function LegNode({ id, data, selected }: NodeProps<SNode>) {
  const ui = useStudio();
  const leg = ui.legs.find((l) => l.id === data.legId);
  if (!leg) return null;
  const meta = LEG_META[leg.type];
  const Icon = meta.icon;
  const cat = LEG_CATEGORY[leg.type];
  const tone = KIND_TONE[cat];
  const row = ui.preview[leg.id];
  const skipped = row?.skipped;
  const active = ui.sim?.stage === 2 && !skipped;
  const done = !!ui.sim && ui.sim.stage >= 3 && !skipped;
  const dim = (ui.hoverIds && !ui.hoverIds.has(id)) || (ui.sim?.running && !active && !done);
  const issue = ui.issueIds.has(leg.id);
  const summary =
    leg.type === "wallet"
      ? leg.address ? `SOL → ${short(leg.address, 4, 4)}` : "Set a wallet address"
      : leg.type === "usdc"
        ? leg.address ? `Jupiter → USDC → ${short(leg.address, 4, 4)}` : "Set the receiving wallet"
        : leg.type === "buyback_burn"
          ? `${ui.coin?.coin.graduated ? "PumpSwap" : "Bonding curve"} buy, then burn`
          : leg.type === "holder_rewards"
            ? "SOL → holders by token balance"
            : ui.coin && !ui.coin.coin.graduated ? "Waits for graduation" : "PumpSwap pool · LP to you";
  const btn = "press size-7 flex items-center justify-center rounded-[8px] text-muted hover:text-fg hover:bg-hover";
  return (
    <div className={cn("group relative w-[250px] transition-opacity duration-200", (dim || (ui.sim && skipped)) && "opacity-35")}>
      {!ui.sim && (
        <div className="nodrag absolute -top-10 right-0 flex items-center gap-0.5 p-0.5 rounded-[11px] bg-surface border border-line shadow-sm opacity-0 translate-y-1 pointer-events-none group-hover:opacity-100 group-hover:translate-y-0 group-hover:pointer-events-auto transition-all duration-150">
          {ui.canDuplicate(leg.type) && (
            <Tooltip content="Duplicate">
              <button className={btn} onClick={(e) => { e.stopPropagation(); ui.duplicate(leg.id); }} aria-label="Duplicate destination">
                <Copy className="size-3.5" />
              </button>
            </Tooltip>
          )}
          <Tooltip content="Delete">
            <button className={cn(btn, "hover:text-neg hover:bg-neg-soft")} onClick={(e) => { e.stopPropagation(); ui.remove(leg.id); }} aria-label="Delete destination">
              <Trash className="size-3.5" />
            </button>
          </Tooltip>
        </div>
      )}
      <Pulse on={!!active} />
      <div className={cn("relative rounded-[16px] bg-surface border transition-[box-shadow,border-color] duration-200", frame(!!selected, !!active))}>
        <Handle type="target" position={Position.Left} style={{ borderColor: ui.legColor(leg.id) }} />
        <div className="flex items-start gap-2.5 px-3.5 pt-3">
          <Glyph tone={tone}><Icon strokeWidth={2} /></Glyph>
          <div className="flex-1 min-w-0">
            <div className="text-[10.5px] font-semibold uppercase tracking-[0.07em]" style={{ color: tone.fg }}>{cat === "destination" ? "Destination" : "Action"}</div>
            <div className="text-[13.5px] font-semibold tracking-[-0.01em] truncate leading-snug">{leg.label.trim() || meta.name}</div>
          </div>
          <div className="flex items-center gap-1 pt-0.5">
            {issue && (
              <Tooltip content="Needs attention">
                <TriangleExclamationPoint className="size-3.5 text-warn" />
              </Tooltip>
            )}
            {done && <CircleCheck className="size-4 text-pos" />}
            <span className="mono text-[13px] font-semibold">{Number(leg.percent) || 0}%</span>
          </div>
        </div>
        <div className="px-3.5 pt-1.5 pb-3">
          <div className="text-[12px] text-muted truncate">{summary}</div>
          {row && ui.claim !== null && (
            <div className={cn("mt-1.5 mono text-[11.5px]", skipped ? "text-warn" : "text-fg-2")}>
              {skipped ? (row.reason === "graduation" ? "Kept until graduation" : "Below minimum · kept") : `${sol(row.lamports, 4)} next run`}
            </div>
          )}
        </div>
      </div>
      <SimChip show={!!done || !!active} lamports={row?.lamports ?? 0n} />
    </div>
  );
});

export const KeepNode = memo(function KeepNode({ id, selected }: NodeProps<SNode>) {
  const ui = useStudio();
  const active = ui.sim?.stage === 2;
  const done = !!ui.sim && ui.sim.stage >= 3;
  const dim = (ui.hoverIds && !ui.hoverIds.has(id)) || (ui.sim?.running && !active && !done);
  return (
    <div className={cn("group relative w-[250px] transition-opacity duration-200", dim && "opacity-35")}>
      <div className={cn("relative rounded-[16px] bg-surface-2 border border-dashed transition-[box-shadow,border-color] duration-200", selected ? "border-orange" : "border-line-strong")}>
        <Handle type="target" position={Position.Left} />
        <div className="flex items-start gap-2.5 px-3.5 py-3">
          <Glyph tone={KIND_TONE.destination}><Wallet strokeWidth={2} /></Glyph>
          <div className="flex-1 min-w-0">
            <div className="text-[10.5px] font-semibold uppercase tracking-[0.07em]" style={{ color: KIND_TONE.destination.fg }}>Your wallet</div>
            <div className="text-[13.5px] font-semibold tracking-[-0.01em] truncate leading-snug">Stays with you</div>
            <div className="text-[12px] text-muted truncate mono">{ui.wallet ? short(ui.wallet, 4, 4) : "—"}{ui.claim !== null && ` · ${sol(ui.keep.lamports, 4)}`}</div>
          </div>
          {done && <CircleCheck className="size-4 text-pos" />}
        </div>
      </div>
      <SimChip show={done} lamports={ui.keep.lamports} />
    </div>
  );
});

export const nodeTypes = { source: SourceNode, split: SplitNode, leg: LegNode, keep: KeepNode };
