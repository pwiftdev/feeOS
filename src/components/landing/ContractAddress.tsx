"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { cn } from "@/lib/format";

export const FEE_CA = "4MoNjUbTtTHkJgKygWCPD48JsnbdShy5WqppxX8Kpump";

// The $FEE contract address, copyable. Links nowhere: the address itself is the content.
export function ContractAddress({ className }: { className?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard?.writeText(FEE_CA).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1600);
        });
      }}
      aria-label={`Copy $FEE contract address ${FEE_CA}`}
      className={cn("press group inline-flex max-w-full items-center gap-2.5 rounded-full border border-white/15 bg-white/[0.07] py-2 pl-4 pr-3 text-white backdrop-blur transition-colors hover:bg-white/[0.12]", className)}
    >
      <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-white/55">CA</span>
      <span className="mono min-w-0 truncate text-[12.5px] text-white/90 sm:text-[13px]">{FEE_CA}</span>
      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-white/10">
        {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      </span>
    </button>
  );
}
