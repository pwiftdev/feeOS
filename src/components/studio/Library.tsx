"use client";

import { motion } from "framer-motion";
import { GripVertical, PanelLeft, Plus, Sparkles } from "lucide-react";
import { LEG_META } from "@/components/feeos/legs";
import { PRESETS } from "@/components/feeos/useFlowDraft";
import type { LegType } from "@/lib/api";
import { cn } from "@/lib/format";
import { Tooltip } from "../ui";
import { KIND_TONE, LEG_CATEGORY } from "./context";

const ORDER: LegType[] = ["holder_rewards", "buyback_burn", "liquidity", "usdc", "wallet"];

export function Library({
  open,
  setOpen,
  onAdd,
  onPreset,
  disabled,
}: {
  open: boolean;
  setOpen: (v: boolean) => void;
  onAdd: (t: LegType) => void;
  onPreset: (id: string) => void;
  disabled: (t: LegType) => string | null;
}) {
  if (!open)
    return (
      <Tooltip content="Module library" side="right" className="absolute top-4 left-4 z-10">
        <button onClick={() => setOpen(true)} className="press glass shadow-md size-10 rounded-[12px] flex items-center justify-center text-fg-2 hover:text-fg" aria-label="Open module library">
          <Plus className="size-[18px]" />
        </button>
      </Tooltip>
    );

  return (
    <motion.div
      initial={{ opacity: 0, x: -12 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ type: "spring", stiffness: 420, damping: 36 }}
      className="absolute top-4 left-4 bottom-4 z-10 w-[248px] glass-panel rounded-[20px] shadow-md flex flex-col overflow-hidden"
    >
      <div className="flex items-center justify-between px-3.5 pt-3.5 pb-2">
        <div>
          <div className="text-[13.5px] font-semibold tracking-[-0.01em]">Modules</div>
          <div className="text-[11.5px] text-muted">Drag onto the canvas</div>
        </div>
        <button onClick={() => setOpen(false)} className="press p-1.5 rounded-lg text-faint hover:text-fg hover:bg-hover" aria-label="Hide module library">
          <PanelLeft className="size-4" />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto px-2 pb-3">
        <div className="px-1.5 pt-1.5 pb-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-faint">Actions & destinations</div>
        {ORDER.map((t) => {
          const m = LEG_META[t];
          const I = m.icon;
          const tone = KIND_TONE[LEG_CATEGORY[t]];
          const why = disabled(t);
          return (
            <div
              key={t}
              draggable={!why}
              onDragStart={(e) => {
                e.dataTransfer.setData("application/feeos-leg", t);
                e.dataTransfer.effectAllowed = "move";
              }}
              onDoubleClick={() => !why && onAdd(t)}
              title={why ?? m.blurb}
              className={cn("group flex items-center gap-2.5 px-1.5 py-1.5 rounded-[11px] transition-all", why ? "opacity-45 cursor-not-allowed" : "cursor-grab active:cursor-grabbing hover:bg-surface hover:shadow-xs")}
            >
              <span className="size-8 rounded-[9px] flex items-center justify-center shrink-0 [&>svg]:size-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.6),inset_0_0_0_1px_rgba(0,0,0,0.04)]" style={{ color: tone.fg, background: `linear-gradient(160deg, var(--glyph-sheen) 0%, ${tone.bg} 55%), ${tone.bg}` }}>
                <I strokeWidth={2} />
              </span>
              <span className="flex-1 min-w-0">
                <span className="block text-[12.5px] font-medium text-fg truncate">{m.name}</span>
                <span className="block text-[11px] text-muted truncate">{why ?? m.blurb}</span>
              </span>
              {!why && (
                <>
                  <button onClick={() => onAdd(t)} className="press opacity-0 group-hover:opacity-100 p-1 rounded-md text-muted hover:text-orange hover:bg-orange-soft" aria-label={`Add ${m.name}`}>
                    <Plus className="size-3.5" />
                  </button>
                  <GripVertical className="size-3.5 text-faint opacity-0 group-hover:opacity-100 -ml-1" />
                </>
              )}
            </div>
          );
        })}
        <div className="px-1.5 pt-4 pb-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-faint">Templates</div>
        {PRESETS.map((p) => (
          <button key={p.id} onClick={() => onPreset(p.id)} className="press w-full text-left flex items-start gap-2.5 px-1.5 py-1.5 rounded-[11px] hover:bg-surface hover:shadow-xs">
            <span className="glass-orange size-8 rounded-[9px] flex items-center justify-center shrink-0 text-white [&>svg]:size-3.5 [&>svg]:relative [&>svg]:z-[1]">
              <Sparkles />
            </span>
            <span className="min-w-0">
              <span className="block text-[12.5px] font-medium text-fg">{p.name}</span>
              <span className="block text-[11px] text-muted leading-4">{p.note}</span>
            </span>
          </button>
        ))}
      </div>
    </motion.div>
  );
}
