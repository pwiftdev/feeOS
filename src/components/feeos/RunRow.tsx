"use client";

import { useState } from "react";
import { ChevronDown, RotateCcw } from "lucide-react";
import { Badge, Button } from "@/components/ui";
import { sol, type Run, type RunStatus } from "@/lib/api";
import { cn, dateFmt } from "@/lib/format";
import { StepList } from "./RunDialog";

const STATUS: Record<RunStatus, { label: string; tone: "pos" | "warn" | "neg" | "neutral" | "orange" }> = {
  completed: { label: "Completed", tone: "pos" },
  partial: { label: "Partly done", tone: "warn" },
  running: { label: "In progress", tone: "orange" },
  prepared: { label: "Not signed", tone: "neutral" },
  failed: { label: "Failed", tone: "neg" },
  expired: { label: "Expired", tone: "neutral" },
};

export function RunRow({ run, onResume }: { run: Run; onResume?: (run: Run) => void }) {
  const [open, setOpen] = useState(false);
  const status = STATUS[run.status];
  const confirmed = run.steps.filter((s) => s.status === "confirmed").length;
  const resumable =
    onResume &&
    run.steps[0]?.status === "confirmed" &&
    run.steps.some((s) => s.status === "failed" || s.status === "expired");
  return (
    <div className="px-5 py-3.5">
      <div className="flex flex-wrap items-center gap-3">
        <button onClick={() => setOpen((v) => !v)} className="flex items-center gap-3 flex-1 min-w-0 text-left" aria-expanded={open}>
          <ChevronDown className={cn("size-4 text-muted transition-transform", open && "rotate-180")} />
          <div className="min-w-0">
            <div className="text-[13.5px] font-medium">
              {run.steps[0]?.status === "confirmed" ? "Claimed" : "Claim of"} {sol(run.claimLamports)}
              {run.automated && <span className="ml-2 align-middle"><Badge tone="neutral">Automatic</Badge></span>}
            </div>
            <div className="text-[12px] text-muted">
              {dateFmt(new Date(run.createdAt).getTime(), true)} · {confirmed}/{run.steps.length} steps confirmed
            </div>
          </div>
        </button>
        <Badge tone={status.tone} dot>{status.label}</Badge>
        {resumable && (
          <Button size="sm" onClick={() => onResume!(run)}>
            <RotateCcw className="size-3.5" /> Finish
          </Button>
        )}
      </div>
      {open && (
        <div className="mt-3 pl-7">
          <StepList run={run} />
        </div>
      )}
    </div>
  );
}
