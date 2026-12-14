"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronDown, PanelLeft, Search, GripVertical, Plus } from "lucide-react";
import { MODULES, CATEGORY_LABEL, CATEGORY_TONE } from "@/lib/modules";
import type { ModuleCategory, ModuleType } from "@/lib/types";
import { cn } from "@/lib/format";
import { Tooltip } from "../ui";

const ORDER: ModuleCategory[] = ["source", "logic", "action", "destination"];

export function Library({ onAdd, open, setOpen }: { onAdd: (t: ModuleType) => void; open: boolean; setOpen: (v: boolean) => void }) {
  const [q, setQ] = useState("");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  if (!open)
    return (
      <Tooltip content="Module library" side="right" className="absolute top-4 left-4 z-10">
        <button onClick={() => setOpen(true)} className="press glass shadow-md size-10 rounded-[12px] flex items-center justify-center text-fg-2 hover:text-fg" aria-label="Open module library">
          <Plus className="size-[18px]" />
        </button>
      </Tooltip>
    );

  const s = q.trim().toLowerCase();
  return (
    <motion.div
      initial={{ opacity: 0, x: -12 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ type: "spring", stiffness: 420, damping: 36 }}
      className="absolute top-4 left-4 bottom-4 z-10 w-[248px] glass rounded-[20px] shadow-md flex flex-col overflow-hidden"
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
      <div className="px-3 pb-2">
        <div className="flex items-center gap-2 h-8 px-2.5 rounded-[10px] bg-surface border border-line focus-within:border-orange/50">
          <Search className="size-3.5 text-faint" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search modules" className="flex-1 min-w-0 bg-transparent outline-none text-[12.5px] placeholder:text-faint" />
        </div>
      </div>
      <div className="flex-1 overflow-y-auto px-2 pb-3">
        {ORDER.map((cat) => {
          const items = MODULES.filter((m) => m.category === cat && (!s || (m.name + m.description).toLowerCase().includes(s)));
          if (!items.length) return null;
          const isCol = collapsed[cat] && !s;
          const tone = CATEGORY_TONE[cat];
          return (
            <div key={cat} className="mt-1.5">
              <button onClick={() => setCollapsed((c) => ({ ...c, [cat]: !c[cat] }))} className="w-full flex items-center gap-2 px-1.5 py-1.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-faint hover:text-muted">
                <span className="size-1.5 rounded-full" style={{ background: tone.fg }} />
                <span className="flex-1 text-left">{CATEGORY_LABEL[cat]}</span>
                <ChevronDown className={cn("size-3.5 transition-transform", isCol && "-rotate-90")} />
              </button>
              <AnimatePresence initial={false}>
                {!isCol && (
                  <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2 }} className="overflow-hidden">
                    {items.map((m) => {
                      const I = m.icon;
                      return (
                        <div
                          key={m.type}
                          draggable
                          onDragStart={(e) => {
                            e.dataTransfer.setData("application/feeos-module", m.type);
                            e.dataTransfer.effectAllowed = "move";
                          }}
                          onDoubleClick={() => onAdd(m.type)}
                          className="group flex items-center gap-2.5 px-1.5 py-1.5 rounded-[11px] cursor-grab active:cursor-grabbing hover:bg-surface hover:shadow-xs transition-all"
                        >
                          <span className="size-8 rounded-[9px] flex items-center justify-center shrink-0 [&>svg]:size-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.6),inset_0_0_0_1px_rgba(0,0,0,0.04)]" style={{ color: tone.fg, background: `linear-gradient(160deg, rgba(255,255,255,0.7) 0%, ${tone.bg} 55%), ${tone.bg}` }}>
                            <I strokeWidth={2} />
                          </span>
                          <span className="flex-1 min-w-0">
                            <span className="block text-[12.5px] font-medium text-fg truncate">{m.name}</span>
                            <span className="block text-[11px] text-muted truncate">{m.description}</span>
                          </span>
                          <Tooltip content="Add to canvas" side="left">
                            <button onClick={() => onAdd(m.type)} className="press opacity-0 group-hover:opacity-100 p-1 rounded-md text-muted hover:text-orange hover:bg-orange-soft" aria-label={`Add ${m.name}`}>
                              <Plus className="size-3.5" />
                            </button>
                          </Tooltip>
                          <GripVertical className="size-3.5 text-faint opacity-0 group-hover:opacity-100 -ml-1" />
                        </div>
                      );
                    })}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          );
        })}
      </div>
    </motion.div>
  );
}
