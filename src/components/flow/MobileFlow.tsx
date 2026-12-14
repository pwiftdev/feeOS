"use client";

import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronRight, Plus, ArrowDown, X } from "lucide-react";
import type { FEdge, FNode, SimView } from "./context";
import { useFlowUI } from "./context";
import { MODULES, MODULE_MAP, CATEGORY_TONE, summarize } from "@/lib/modules";
import { computeLevels } from "@/lib/engine";
import type { ModuleType } from "@/lib/types";
import { LogoMark } from "../ui";
import { cn, fmt } from "@/lib/format";

export function MobileFlow({ nodes, edges, onOpen, panel, onAdd, sim }: { nodes: FNode[]; edges: FEdge[]; onOpen: (id: string) => void; panel: React.ReactNode; onAdd: (t: ModuleType) => void; sim: SimView | null }) {
  const ui = useFlowUI();
  const [addOpen, setAddOpen] = useState(false);
  const levels = useMemo(() => {
    const { level } = computeLevels(
      nodes.map((n) => ({ id: n.id, data: n.data })),
      edges.map((e) => ({ id: e.id, source: e.source, target: e.target, sourceHandle: e.sourceHandle ?? null })),
    );
    const g: FNode[][] = [];
    nodes.forEach((n) => (g[level[n.id] ?? 0] ??= []).push(n));
    return g.filter(Boolean);
  }, [nodes, edges]);

  return (
    <div className="relative flex-1 min-h-0 overflow-y-auto bg-bg" style={{ backgroundImage: "radial-gradient(var(--grid-dot) 1px, transparent 1px)", backgroundSize: "18px 18px" }}>
      <div className="px-4 py-5 space-y-2 max-w-md mx-auto">
        <div className="text-[12px] text-muted mb-2">Simplified vertical view. Tap a module to configure it.</div>
        {levels.map((lv, i) => (
          <div key={i}>
            {i > 0 && (
              <div className="flex justify-center py-1.5 text-faint">
                <ArrowDown className="size-4" />
              </div>
            )}
            <div className="space-y-2">
              {lv.map((n) => {
                const def = MODULE_MAP[n.data.moduleType];
                const tone = CATEGORY_TONE[def.category];
                const I = def.icon;
                const outs = edges.filter((e) => e.source === n.id);
                const done = sim?.doneNodes.has(n.id);
                const amt = sim?.nodeAmount[n.id];
                return (
                  <button key={n.id} onClick={() => onOpen(n.id)} className={cn("press w-full text-left rounded-[16px] bg-surface border shadow-sm p-3.5", done ? "border-orange" : "border-line", !n.data.enabled && "opacity-60 border-dashed")}>
                    <div className="flex items-center gap-3">
                      {n.data.moduleType === "vault" ? (
                        <LogoMark size={36} />
                      ) : (
                        <span className="size-9 rounded-[11px] flex items-center justify-center [&>svg]:size-[17px]" style={{ color: tone.fg, background: tone.bg }}>
                          <I />
                        </span>
                      )}
                      <div className="flex-1 min-w-0">
                        <div className="text-[10.5px] font-semibold uppercase tracking-[0.07em]" style={{ color: tone.fg }}>
                          {def.category}
                        </div>
                        <div className="text-[14px] font-semibold truncate">{n.data.label}</div>
                        <div className="text-[12px] text-muted truncate">{summarize(n.data, ui.recipientName)}</div>
                      </div>
                      {amt && done ? <span className="mono text-[12px] font-semibold text-orange">+{fmt(amt.amount)} {amt.token}</span> : <ChevronRight className="size-4 text-faint" />}
                    </div>
                    {outs.length > 1 && (
                      <div className="mt-3 pt-2.5 border-t border-line space-y-1">
                        {outs.map((e) => (
                          <div key={e.id} className="flex items-center justify-between text-[12px]">
                            <span className="text-muted truncate">→ {nodes.find((x) => x.id === e.target)?.data.label}</span>
                            <span className="mono text-fg-2">{ui.edgeLabels[e.id]?.split(" · ")[0]}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
        <button onClick={() => setAddOpen(true)} className="press w-full mt-4 h-11 rounded-[14px] border border-dashed border-line-strong text-[13px] font-medium text-fg-2 flex items-center justify-center gap-2 bg-surface/60">
          <Plus className="size-4" /> Add module
        </button>
      </div>
      <AnimatePresence>{panel}</AnimatePresence>
      <AnimatePresence>
        {addOpen && (
          <motion.div className="fixed inset-0 z-50" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <div className="absolute inset-0 bg-black/30" onClick={() => setAddOpen(false)} />
            <motion.div initial={{ y: 40 }} animate={{ y: 0 }} exit={{ y: 40 }} className="absolute inset-x-0 bottom-0 max-h-[70vh] overflow-y-auto bg-surface rounded-t-[22px] border-t border-line p-4">
              <div className="flex items-center justify-between mb-3">
                <span className="text-[15px] font-semibold">Add module</span>
                <button onClick={() => setAddOpen(false)} className="p-1.5 rounded-lg text-muted" aria-label="Close">
                  <X className="size-4" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {MODULES.filter((m) => m.type !== "vault").map((m) => {
                  const I = m.icon;
                  return (
                    <button
                      key={m.type}
                      onClick={() => {
                        onAdd(m.type);
                        setAddOpen(false);
                      }}
                      className="press flex items-center gap-2 p-2.5 rounded-[12px] border border-line text-left text-[12.5px] font-medium"
                    >
                      <I className="size-4 text-muted shrink-0" /> {m.name}
                    </button>
                  );
                })}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
