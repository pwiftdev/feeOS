"use client";

import { memo } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { AnimatePresence, motion } from "framer-motion";
import { Copy, Lock, Power, Trash, CircleCheck, TriangleExclamationPoint } from "lucide-react";
import { MODULE_MAP, CATEGORY_TONE, summarize, metricLabel } from "@/lib/modules";
import { useFlowUI, type FNode } from "./context";
import { LogoMark, Tooltip } from "../ui";
import { cn, fmt } from "@/lib/format";

const OUT_COLORS = ["#ff571a", "#ffab42", "#d93a0a", "#670f26", "#ff7a1a", "#b3261e", "#8a4b2a"];

function HoverControls({ id, enabled }: { id: string; enabled: boolean }) {
  const ui = useFlowUI();
  const btn = "press size-7 flex items-center justify-center rounded-[8px] text-muted hover:text-fg hover:bg-hover";
  return (
    <div className="nodrag absolute -top-10 right-0 flex items-center gap-0.5 p-0.5 rounded-[11px] bg-surface border border-line shadow-sm opacity-0 translate-y-1 pointer-events-none group-hover:opacity-100 group-hover:translate-y-0 group-hover:pointer-events-auto transition-all duration-150">
      <Tooltip content={enabled ? "Disable" : "Enable"}>
        <button className={btn} onClick={(e) => { e.stopPropagation(); ui.toggleEnabled(id); }} aria-label={enabled ? "Disable module" : "Enable module"}>
          <Power className={cn("size-3.5", enabled ? "text-pos" : "")} />
        </button>
      </Tooltip>
      <Tooltip content="Duplicate">
        <button className={btn} onClick={(e) => { e.stopPropagation(); ui.duplicate(id); }} aria-label="Duplicate module">
          <Copy className="size-3.5" />
        </button>
      </Tooltip>
      <Tooltip content="Delete">
        <button className={cn(btn, "hover:text-neg hover:bg-neg-soft")} onClick={(e) => { e.stopPropagation(); ui.remove(id); }} aria-label="Delete module">
          <Trash className="size-3.5" />
        </button>
      </Tooltip>
    </div>
  );
}

function SimChip({ id }: { id: string }) {
  const { sim } = useFlowUI();
  const amt = sim?.nodeAmount[id];
  const show = sim && (sim.doneNodes.has(id) || sim.activeNodes.has(id)) && amt;
  return (
    <AnimatePresence>
      {show && (
        <motion.div
          initial={{ opacity: 0, y: -4, scale: 0.9 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0 }}
          transition={{ type: "spring", stiffness: 500, damping: 26 }}
          className="absolute -bottom-3.5 left-1/2 -translate-x-1/2 z-10 inline-flex items-center gap-1 h-6 px-2.5 rounded-full text-[11.5px] font-semibold mono text-white whitespace-nowrap shadow-[0_4px_12px_-2px_rgba(255,87,26,0.5)]"
          style={{ background: "linear-gradient(180deg,#ff7a1a,#ff571a)" }}
        >
          +{fmt(amt.amount, amt.token === "USDC" ? 2 : 2)} {amt.token}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function useNodeState(id: string) {
  const ui = useFlowUI();
  const simActive = !!ui.sim?.activeNodes.has(id);
  const simDone = !!ui.sim?.doneNodes.has(id);
  const simIdle = !!ui.sim && !simActive && !simDone;
  const dim = (ui.hoverNodes && !ui.hoverNodes.has(id)) || (ui.sim?.running && simIdle);
  const hasIssue = ui.issueNodes.has(id);
  return { ui, simActive, simDone, dim, hasIssue };
}

export const ModuleNode = memo(function ModuleNode({ id, data, selected }: NodeProps<FNode>) {
  const def = MODULE_MAP[data.moduleType];
  const { ui, simActive, simDone, dim, hasIssue } = useNodeState(id);
  const Icon = def.icon;
  const tone = CATEGORY_TONE[def.category];
  const isSource = def.category === "source";
  const isDest = def.category === "destination";
  const isSplit = data.moduleType === "split";
  const isCond = data.moduleType === "conditional";
  const multiOut = isSplit || isCond;
  const total = (data.outputs ?? []).reduce((s, o) => s + o.pct, 0);

  return (
    <div className={cn("group relative w-[240px] transition-opacity duration-200", dim && "opacity-35")}>
      <HoverControls id={id} enabled={data.enabled} />
      {simActive && <motion.div layoutId={undefined} className="absolute -inset-[6px] rounded-[21px] border-2 border-orange/60" animate={{ opacity: [0.4, 1, 0.4] }} transition={{ duration: 1, repeat: Infinity }} />}
      <div
        className={cn(
          "relative rounded-[16px] bg-surface border transition-[box-shadow,border-color] duration-200",
          selected ? "border-orange shadow-[0_0_0_3px_rgba(255,87,26,0.15),var(--shadow-md)]" : simActive ? "border-orange shadow-[0_0_0_4px_rgba(255,87,26,0.18),0_12px_32px_-8px_rgba(255,87,26,0.45)]" : "border-line shadow-sm hover:border-line-strong hover:shadow-md",
          !data.enabled && "border-dashed bg-surface-2",
        )}
      >
        {!isSource && <Handle type="target" position={Position.Left} />}
        <div className={cn("flex items-start gap-2.5 px-3.5 pt-3", !data.enabled && "opacity-55")}>
          <span
            className="relative size-9 rounded-[11px] flex items-center justify-center shrink-0 [&>svg]:size-[17px] shadow-[inset_0_1px_0_rgba(255,255,255,0.6),inset_0_0_0_1px_rgba(0,0,0,0.04)]"
            style={{ color: tone.fg, background: `linear-gradient(160deg, rgba(255,255,255,0.7) 0%, ${tone.bg} 55%), ${tone.bg}` }}
          >
            <Icon strokeWidth={2} />
          </span>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-[10.5px] font-semibold uppercase tracking-[0.07em]" style={{ color: tone.fg }}>
                {def.category === "destination" ? "Destination" : def.category}
              </span>
              {!data.enabled && <span className="text-[10px] font-medium text-faint uppercase tracking-wide">· Off</span>}
            </div>
            <div className="text-[13.5px] font-semibold tracking-[-0.01em] text-fg truncate leading-snug">{data.label}</div>
          </div>
          <div className="flex items-center gap-1 pt-0.5">
            {hasIssue && (
              <Tooltip content="Needs attention">
                <TriangleExclamationPoint className="size-3.5 text-warn" />
              </Tooltip>
            )}
            {simDone && <CircleCheck className="size-4 text-pos" />}
            {!simDone && !hasIssue && <span className={cn("size-2 rounded-full mt-1", data.enabled ? "bg-pos" : "bg-faint")} />}
          </div>
        </div>

        {!multiOut && <div className={cn("px-3.5 pt-1.5 pb-3 text-[12px] text-muted truncate", !data.enabled && "opacity-55")}>{summarize(data, ui.recipientName)}</div>}

        {isSplit && (
          <div className="pt-2 pb-2">
            <div className="mx-3.5 mb-2 flex h-1.5 rounded-full overflow-hidden bg-sunken">
              {(data.outputs ?? []).map((o, i) => (
                <span key={o.id} style={{ width: `${o.pct}%`, background: OUT_COLORS[i % OUT_COLORS.length] }} />
              ))}
            </div>
            {(data.outputs ?? []).map((o, i) => (
              <div key={o.id} className="relative flex items-center gap-2 h-[26px] px-3.5 text-[12.5px]">
                <span className="size-1.5 rounded-full shrink-0" style={{ background: OUT_COLORS[i % OUT_COLORS.length] }} />
                <span className="flex-1 truncate text-fg-2">{o.label}</span>
                {o.recipientId && ui.lockedRecipients.has(o.recipientId) && <Lock className="size-3 text-orange" />}
                <span className="mono font-medium text-fg">{fmt(o.pct, 0)}%</span>
                <Handle type="source" position={Position.Right} id={o.id} style={{ borderColor: OUT_COLORS[i % OUT_COLORS.length] }} />
              </div>
            ))}
            <div className={cn("mx-3.5 mt-1.5 pt-2 border-t border-line flex items-center justify-between text-[11.5px]", Math.abs(total - 100) > 0.001 ? "text-neg" : "text-muted")}>
              <span>Allocated</span>
              <span className="mono font-medium">{fmt(total, 0)}%</span>
            </div>
          </div>
        )}

        {isCond && (
          <div className="pt-1.5 pb-2.5">
            <div className="mx-3.5 mb-2 px-2.5 py-1.5 rounded-[9px] bg-sunken text-[11.5px] mono text-fg-2 truncate">
              IF {metricLabel(data.condMetric)} {data.condOp === "lt" ? "<" : ">"} {data.condValue}
            </div>
            {[
              { h: "then", label: `Then ${data.thenPct}%`, sub: data.condTargetLabel ?? "Target", c: "#ff571a" },
              { h: "else", label: `Else ${data.elsePct}%`, sub: `rest → remainder`, c: "#ffab42" },
            ].map((r) => (
              <div key={r.h} className="relative flex items-center gap-2 h-[26px] px-3.5 text-[12.5px]">
                <span className="size-1.5 rounded-full" style={{ background: r.c }} />
                <span className="font-medium text-fg">{r.label}</span>
                <span className="flex-1 truncate text-muted text-[11.5px]">{r.sub}</span>
                <Handle type="source" position={Position.Right} id={r.h} style={{ borderColor: r.c }} />
              </div>
            ))}
          </div>
        )}

        {!isDest && !multiOut && <Handle type="source" position={Position.Right} />}
      </div>
      <SimChip id={id} />
    </div>
  );
});

export const VaultNode = memo(function VaultNode({ id, data, selected }: NodeProps<FNode>) {
  const { ui, simActive, simDone, dim } = useNodeState(id);
  return (
    <div className={cn("group relative w-[220px] transition-opacity duration-200", dim && "opacity-35")}>
      <HoverControls id={id} enabled={data.enabled} />
      {simActive && <motion.div className="absolute -inset-[6px] rounded-[25px] border-2 border-orange/60" animate={{ opacity: [0.4, 1, 0.4] }} transition={{ duration: 1, repeat: Infinity }} />}
      <div
        className={cn(
          "relative rounded-[20px] overflow-hidden border bg-surface transition-[box-shadow,border-color] duration-200",
          selected ? "border-orange shadow-[0_0_0_3px_rgba(255,87,26,0.18),var(--shadow-md)]" : simActive ? "border-orange shadow-[0_0_0_4px_rgba(255,87,26,0.2),0_16px_40px_-8px_rgba(255,87,26,0.5)]" : "border-orange/25 shadow-[0_10px_30px_-12px_rgba(255,87,26,0.35),var(--shadow-sm)]",
        )}
      >
        <div className="absolute inset-0 pointer-events-none" style={{ background: "radial-gradient(100% 70% at 15% 0%, rgba(255,171,66,0.22), rgba(255,122,26,0.06) 45%, transparent 75%)" }} />
        <Handle type="target" position={Position.Left} />
        <div className={cn("relative p-4", !data.enabled && "opacity-55")}>
          <div className="flex items-start justify-between">
            <LogoMark size={46} className="drop-shadow-[0_8px_16px_rgba(217,58,10,0.35)]" />
            <span className="inline-flex items-center gap-1 h-5 px-1.5 rounded-full bg-surface/80 border border-line text-[10.5px] font-medium text-muted">
              {simDone ? <CircleCheck className="size-3 text-pos" /> : <span className={cn("size-1.5 rounded-full", data.enabled ? "bg-pos pulse-dot" : "bg-faint")} />}
              {data.enabled ? "Live" : "Paused"}
            </span>
          </div>
          <div className="mt-3 text-[14.5px] font-semibold tracking-[-0.02em]">{data.label}</div>
          <div className="flex items-baseline justify-between mt-1">
            <span className="mono text-[17px] font-semibold tracking-[-0.03em]">{fmt(ui.vaultBalance)}</span>
            <span className="text-[11.5px] text-muted">SOL held</span>
          </div>
          <div className="mt-2.5 pt-2.5 border-t border-line text-[11.5px] text-muted flex items-center justify-between">
            <span>Non-custodial PDA</span>
            <span className="mono">v7</span>
          </div>
        </div>
        <Handle type="source" position={Position.Right} />
      </div>
      <SimChip id={id} />
    </div>
  );
});

export const nodeTypes = { module: ModuleNode, vault: VaultNode };
