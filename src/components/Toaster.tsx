"use client";

import { AnimatePresence, motion } from "framer-motion";
import { CircleCheck, Info, TriangleExclamationPoint, X } from "lucide-react";
import { useToast } from "@/store/useToast";
import { cn } from "@/lib/format";

export function Toaster() {
  const { toasts, dismiss } = useToast();
  return (
    <div className="fixed bottom-5 right-5 z-[300] flex flex-col gap-2 w-[360px] max-w-[calc(100vw-40px)] pointer-events-none">
      <AnimatePresence initial={false}>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            layout
            initial={{ opacity: 0, y: 16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, x: 24, scale: 0.98 }}
            transition={{ type: "spring", stiffness: 420, damping: 32 }}
            className="pointer-events-auto glass rounded-[16px] shadow-md px-3.5 py-3 flex items-start gap-3 bg-surface/90"
          >
            <span className={cn("mt-0.5 shrink-0", t.kind === "success" ? "text-pos" : t.kind === "error" ? "text-neg" : "text-orange")}>
              {t.kind === "success" ? <CircleCheck className="size-[18px]" /> : t.kind === "error" ? <TriangleExclamationPoint className="size-[18px]" /> : <Info className="size-[18px]" />}
            </span>
            <div className="flex-1 min-w-0">
              <div className="text-[13.5px] font-medium text-fg">{t.title}</div>
              {t.body && <div className="text-[12.5px] text-muted mt-0.5 leading-snug">{t.body}</div>}
            </div>
            <button onClick={() => dismiss(t.id)} className="text-faint hover:text-fg p-0.5 -mr-1" aria-label="Dismiss">
              <X className="size-3.5" />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
