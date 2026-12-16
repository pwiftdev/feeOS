"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CircleCheck, CircleX, ExternalLink, LoaderCircle, RotateCcw, ShieldCheck, Timer } from "lucide-react";
import { Button, Modal } from "@/components/ui";
import { useSession } from "@/components/session/Session";
import { errorMessage, sol, solscanTx, type Run, type RunStep } from "@/lib/api";
import { cn, short } from "@/lib/format";
import { toast } from "@/store/useToast";
import { LEG_META } from "./legs";

type Phase = "preparing" | "review" | "signing" | "sending" | "done" | "error";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function StepIcon({ step, active }: { step: RunStep; active: boolean }) {
  if (step.status === "confirmed") return <CircleCheck className="size-[18px] text-pos" />;
  if (step.status === "failed") return <CircleX className="size-[18px] text-neg" />;
  if (step.status === "expired") return <Timer className="size-[18px] text-warn" />;
  if (step.status === "sent" || active) return <LoaderCircle className="size-[18px] text-orange animate-spin" />;
  return <span className="block size-[18px] rounded-full border-2 border-line" />;
}

function HolderPayouts({ details }: { details: RunStep["details"] }) {
  if (!details.holderPayouts) return null;
  let payouts: { wallet: string; lamports: string }[];
  try {
    payouts = JSON.parse(details.holderPayouts);
  } catch {
    return null;
  }
  return (
    <details className="mt-1 text-[12px] text-muted">
      <summary className="cursor-pointer">Pays {payouts.length} holders · snapshot slot {details.holderSnapshotSlot}</summary>
      <ul className="mt-1 space-y-0.5">
        {payouts.map(({ wallet, lamports }) => (
          <li key={wallet} className="flex justify-between gap-2 mono">
            <span title={wallet}>{short(wallet, 6, 6)}</span>
            <span>{sol(lamports, 9)}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

export function StepList({ run, activeIndex = -1 }: { run: Run; activeIndex?: number }) {
  return (
    <ol className="space-y-2">
      {run.steps.map((step, i) => (
        <li key={i} className="flex gap-3 rounded-[12px] border border-line bg-surface px-3.5 py-3">
          <span className="mt-0.5 shrink-0">
            <StepIcon step={step} active={i === activeIndex} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[13.5px] font-medium">{step.description}</div>
            <HolderPayouts details={step.details} />
            {step.kind === "usdc" && step.details.minimumUsdcBaseUnits && (
              <div className="text-[12px] text-muted mt-0.5">
                At least {(Number(step.details.minimumUsdcBaseUnits) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 2 })} USDC
                to {short(step.details.recipient ?? "")}, or the swap reverts.
              </div>
            )}
            {step.kind === "buyback" && step.details.burnBaseUnits && (
              <div className="text-[12px] text-muted mt-0.5">
                Burns exactly {(Number(step.details.burnBaseUnits) / 10 ** Number(step.details.decimals)).toLocaleString("en-US", { maximumFractionDigits: 0 })} tokens · {step.details.venue}
              </div>
            )}
            {step.kind === "liquidity" && (
              <div className="text-[12px] text-muted mt-0.5">LP tokens are sent to your wallet.</div>
            )}
            {step.error && <div className="text-[12px] text-neg mt-1">{step.error}</div>}
            {step.signature && (
              <a
                href={solscanTx(step.signature)}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-1 inline-flex items-center gap-1 mono text-[11.5px] text-orange hover:underline"
              >
                {short(step.signature, 6, 6)} <ExternalLink className="size-3" />
              </a>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

export function RunDialog({
  open,
  onClose,
  resume,
  onRetry,
}: {
  open: boolean;
  onClose: () => void;
  resume?: Run | null;
  onRetry?: (run: Run) => void;
}) {
  const { api, sign, refreshFlow } = useSession();
  const [phase, setPhase] = useState<Phase>("preparing");
  const [run, setRun] = useState<Run | null>(null);
  const [error, setError] = useState("");
  const [active, setActive] = useState(-1);
  const started = useRef(false);

  const prepare = useCallback(async () => {
    if (!api) return;
    setPhase("preparing");
    setError("");
    try {
      const result = resume ? await api.retryRun(resume.id) : await api.prepareRun();
      setRun(result.run);
      setPhase("review");
    } catch (e) {
      setError(errorMessage(e));
      setPhase("error");
    }
  }, [api, resume]);

  useEffect(() => {
    if (open && !started.current) {
      started.current = true;
      void prepare();
    }
    if (!open) {
      started.current = false;
      setRun(null);
      setActive(-1);
    }
  }, [open, prepare]);

  async function execute() {
    if (!api || !run) return;
    const pending = run.steps
      .map((step, index) => ({ step, index }))
      .filter(({ step }) => step.status === "pending" && step.transaction);
    setPhase("signing");
    setError("");
    let signed: string[];
    try {
      signed = await sign(pending.map(({ step }) => step.transaction!));
    } catch (e) {
      setError(errorMessage(e));
      setPhase("review");
      return;
    }
    setPhase("sending");
    let current = run;
    for (let k = 0; k < pending.length; k++) {
      const { index } = pending[k];
      setActive(index);
      try {
        current = (await api.submitStep(current.id, index, signed[k])).run;
        setRun(current);
        const deadline = Date.now() + 90_000;
        while (current.steps[index].status === "sent" && Date.now() < deadline) {
          await sleep(2000);
          current = (await api.run(current.id)).run;
          setRun(current);
        }
      } catch (e) {
        setError(errorMessage(e));
        break;
      }
      if (current.steps[index].status !== "confirmed") break;
    }
    setActive(-1);
    void refreshFlow();
    const ok = current.steps.every((s) => s.status === "confirmed");
    if (ok) toast.success("Flow complete", "Every step confirmed on Solana.");
    setPhase("done");
  }

  const claim = run?.claimLamports;
  const canRetry =
    run && run.steps[0]?.status === "confirmed" && run.steps.some((s) => s.status === "failed" || s.status === "expired");
  const busy = phase === "signing" || phase === "sending";

  return (
    <Modal
      open={open}
      onClose={() => !busy && onClose()}
      width={560}
      title={resume ? "Finish remaining steps" : "Run your flow"}
      subtitle={claim ? `${sol(claim)} of creator fees ${resume ? "claimed earlier" : "ready to claim"}` : "Reading your creator fees on Solana…"}
      footer={
        phase === "review" ? (
          <>
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
            <Button variant="primary" onClick={() => void execute()}>
              Sign {run?.steps.filter((s) => s.status === "pending").length} transaction
              {run && run.steps.filter((s) => s.status === "pending").length > 1 ? "s" : ""}
            </Button>
          </>
        ) : phase === "done" || phase === "error" ? (
          <>
            {phase === "error" && <Button variant="ghost" onClick={() => void prepare()}><RotateCcw className="size-3.5" /> Try again</Button>}
            {canRetry && phase === "done" && onRetry && (
              <Button variant="secondary" onClick={() => onRetry(run)}>
                <RotateCcw className="size-3.5" /> Retry failed steps
              </Button>
            )}
            <Button variant="primary" onClick={onClose}>Close</Button>
          </>
        ) : undefined
      }
    >
      {phase === "preparing" && (
        <div className="flex items-center gap-2.5 py-6 justify-center text-[13.5px] text-muted">
          <LoaderCircle className="size-4 animate-spin" /> Building transactions from live Solana data…
        </div>
      )}
      {phase === "error" && <p className="text-[13.5px] text-neg py-2">{error}</p>}
      {run && phase !== "preparing" && (
        <div className="space-y-4">
          {!resume && (
            <div className="rounded-[14px] bg-surface-2 border border-line p-3.5">
              <div className="text-[12px] font-medium uppercase tracking-[0.06em] text-faint mb-2">Split of this claim</div>
              <div className="space-y-1.5">
                {run.allocations.filter((a) => a.type !== "keep" || BigInt(a.lamports) >= 100_000n).map((a, i) => (
                  <div key={i} className="flex items-center justify-between gap-3 text-[13px]">
                    <span className={cn("truncate", a.skipped && "text-muted line-through")}>
                      {a.type === "keep" ? "Stays in your wallet" : a.label ?? LEG_META[a.type].name}
                      {a.skipped && <span className="no-underline"> </span>}
                    </span>
                    <span className="mono text-fg-2 shrink-0">
                      {a.skipped ? "kept" : sol(a.lamports)}
                    </span>
                  </div>
                ))}
              </div>
              {run.allocations.some((a) => a.skipped) && (
                <p className="text-[11.5px] text-muted mt-2">
                  Crossed-out shares are below their minimum or need a graduated coin, so they stay in your wallet this run.
                </p>
              )}
            </div>
          )}
          <StepList run={run} activeIndex={active} />
          {phase === "review" && (
            <p className="flex gap-2 text-[12px] leading-5 text-muted">
              <ShieldCheck className="size-4 shrink-0 text-pos mt-0.5" />
              Your wallet shows each transaction before you approve. Steps are sent one at a time, and a
              step only goes out after the one before it confirms. Your wallet pays network fees and any
              token-account rent.
            </p>
          )}
          {phase === "signing" && <p className="text-[13px] text-muted">Approve the transactions in your wallet…</p>}
          {error && phase !== "error" && <p className="text-[13px] text-neg">{error}</p>}
        </div>
      )}
    </Modal>
  );
}
