"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { RunDialog } from "@/components/feeos/RunDialog";
import { Welcome } from "@/components/feeos/Welcome";
import { useSession } from "@/components/session/Session";
import { Badge, Button, Card, CopyButton, Input, Skeleton } from "@/components/ui";
import { errorMessage, sol, solscanTx, type Api, type Automation } from "@/lib/api";
import { cn, short } from "@/lib/format";
import { LEG_META } from "@/components/feeos/legs";
import { ArrowRight, Check as CheckIcon, Circle, Lock, Repeat2, Rocket, ShieldAlert, Wallet, Workflow } from "lucide-react";

type Status = Awaited<ReturnType<Api["automation"]>>;

function thresholdAmount(value: string) {
  if (!/^\d{0,1}(?:\.\d{1,9})?$/.test(value) || !value) return null;
  const [whole, fraction = ""] = value.split(".");
  const lamports = Number(whole) * 1_000_000_000 + Number(fraction.padEnd(9, "0"));
  return lamports >= 2_000_000 && lamports <= 1_000_000_000 ? lamports : null;
}

function Check({ ok, title, body, action }: { ok: boolean; title: string; body: string; action?: React.ReactNode }) {
  return (
    <li className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
      <span className={cn("flex size-6 shrink-0 items-center justify-center rounded-full", ok ? "bg-pos text-white" : "border border-line-strong text-faint")}>
        {ok ? <CheckIcon className="size-3.5" strokeWidth={3} /> : <Circle className="size-2" />}
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-[13.5px] font-medium">{title}</div>
        <p className="mt-0.5 text-[12.5px] leading-5 text-muted">{body}</p>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </li>
  );
}

function AutomationWorkspace() {
  const { api, flow, sign } = useSession();
  const [deployments, setDeployments] = useState<Automation[]>([]);
  const [selectedMint, setSelectedMint] = useState("");
  const mint = selectedMint || flow?.mint || deployments[0]?.mint || "";
  const [status, setStatus] = useState<Status | null>(null);
  const [trial, setTrial] = useState("");
  const [threshold, setThreshold] = useState("0.01");
  const [busy, setBusy] = useState(false);
  const [trialOpen, setTrialOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [submitted, setSubmitted] = useState<{ signature: string; acknowledged: boolean; step: "create" | "lock" } | null>(null);
  const [error, setError] = useState("");

  const refresh = useCallback(async (signal?: AbortSignal) => {
    if (!api) return;
    const [{ deployments: existing }, result, history] = await Promise.all([
      api.automations(signal),
      mint ? api.automation(mint, signal) : Promise.resolve(null),
      mint && flow?.mint === mint ? api.runs(signal) : Promise.resolve(null),
    ]);
    if (signal?.aborted) return;
    setDeployments(existing);
    setStatus(result);
    setTrial(history?.runs.find((run) => run.mint === mint && run.flowVersion === flow?.version && run.status === "completed")?.id ?? "");
  }, [api, flow?.mint, flow?.version, mint]);

  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal).catch((failure) => {
      if (!controller.signal.aborted) setError(errorMessage(failure));
    });
    return () => controller.abort();
  }, [refresh]);

  // A submitted step is done once the chain moves on: the next step is offered, or the redirect
  // is visible. Until then keep checking so the page advances without a manual refresh.
  const settleStep = status?.setup?.nextStep;
  const redirectedNow = !!status?.setup?.redirected;
  useEffect(() => {
    if (!submitted) return;
    if (settleStep !== submitted.step || redirectedNow) {
      setSubmitted(null);
      setConfirm(false);
      return;
    }
    const timer = window.setInterval(() => void refresh().catch(() => undefined), 4_000);
    return () => window.clearInterval(timer);
  }, [submitted, settleStep, redirectedNow, refresh]);

  async function perform(task: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await task();
      await refresh();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  const deployment = status?.deployment;
  const restartable = !deployment || (deployment.state === "cancelled" && !!deployment.refundedAt);
  const setup = status?.setup;
  const funded = !!setup && BigInt(setup.balanceLamports) >= BigInt(setup.fundingLamports);
  const nextStep = setup?.nextStep;
  const claimThreshold = thresholdAmount(threshold);
  const trialFlow = flow?.mint === mint ? flow : null;
  // Every destination runs autonomously; an unassigned remainder is paid to the creator.
  const supportsAutomation = !!trialFlow && trialFlow.legs.length > 0;
  const assignedBps = trialFlow?.legs.reduce((sum, leg) => sum + leg.bps, 0) ?? 0;
  const flowSummary = trialFlow
    ? [
        ...trialFlow.legs.map((leg) => `${"label" in leg && leg.type === "wallet" ? leg.label : LEG_META[leg.type].name} ${leg.bps / 100}%`),
        ...(assignedBps < 10_000 ? [`you ${(10_000 - assignedBps) / 100}%`] : []),
      ].join(" · ")
    : "";
  const active = deployment?.state === "active";
  const stages = [
    { label: "Trial run", done: !!trial || (!!deployment && !restartable), hint: "Simulate, then run once with your wallet" },
    { label: "Project wallet", done: !!deployment && !restartable, hint: "feeOS creates a wallet for this coin" },
    { label: "Fund 0.05 SOL", done: active || funded, hint: "Covers network fees for the worker" },
    { label: "Redirect fees", done: active || !!setup?.redirected, hint: "Pump sends creator fees to the project wallet" },
    { label: "Deployed", done: active, hint: "Locked. Runs on its own from here" },
  ];
  const current = Math.max(0, stages.findIndex((stage) => !stage.done));
  const mints = Array.from(new Set([...(flow ? [flow.mint] : []), ...deployments.map((item) => item.mint)]));

  return (
    <div className="mx-auto max-w-[860px] space-y-5">
      <header>
        <h1 className="text-[28px] font-semibold tracking-[-0.02em]">Automation</h1>
        <p className="mt-1.5 text-[14px] text-muted">Deploy your flow once and the feeOS worker claims your Pump.fun fees and pays your split every time enough SOL has built up. No more manual runs.</p>
      </header>
      {status && (
        <Card className="relative overflow-hidden p-5">
          <div className="pointer-events-none absolute -right-20 -top-24 size-64 rounded-full bg-orange/10 blur-3xl" />
          <div className="text-[12px] font-medium uppercase tracking-[0.08em] text-muted">Path to deployment</div>
          <ol className="relative mt-4 grid grid-cols-1 gap-3 sm:grid-cols-5">
            {stages.map((stage, i) => (
              <li key={stage.label} className="flex items-start gap-2.5 sm:flex-col sm:gap-2">
                <div className="flex items-center gap-2 sm:w-full">
                  <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-full text-[12px] font-semibold", stage.done ? "bg-orange text-white" : i === current ? "border-2 border-orange text-orange" : "border border-line-strong text-muted")}>
                    {stage.done ? <CheckIcon className="size-3.5" strokeWidth={3} /> : i + 1}
                  </span>
                  {i < stages.length - 1 && <span className={cn("hidden h-px flex-1 sm:block", stage.done ? "bg-orange" : "bg-line-strong")} />}
                </div>
                <div>
                  <div className={cn("text-[13px] font-medium", stage.done || i === current ? "text-fg" : "text-muted")}>{stage.label}</div>
                  <div className="text-[12px] leading-snug text-muted">{stage.hint}</div>
                </div>
              </li>
            ))}
          </ol>
          {deployment?.state !== "active" && (
            <div className="relative mt-5 flex gap-3 rounded-[12px] border border-warn/30 bg-warn/5 p-3.5 text-[13px]">
              <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warn" />
              <p className="text-fg-2"><span className="font-medium text-fg">Deploying is permanent.</span> Pump redirects 100% of this coin&apos;s creator fees to a feeOS-managed project wallet and the lock cannot be undone. Your split is frozen at the deployed version and the worker is the only way those fees get paid out. Until you sign the lock, you can cancel and get the wallet&apos;s SOL back.</p>
            </div>
          )}
        </Card>
      )}
      {mints.length > 1 && (
        <label className="block text-sm">
          Project
          <select
            className="mt-2 block w-full rounded-lg border border-line bg-surface p-2"
            value={mint}
            disabled={busy}
            onChange={(event) => {
              setSelectedMint(event.target.value);
              setStatus(null);
              setTrial("");
              setConfirm(false);
              setSubmitted(null);
            }}
          >
            {mints.map((key) => <option key={key} value={key}>{key === flow?.mint ? flow.name || short(key) : short(key)}</option>)}
          </select>
        </label>
      )}
      {error && <p role="alert" className="text-sm text-neg">{error}</p>}
      {!mint && !error && <AutomationIntro />}
      {status && restartable && (
        <Card className="p-5 sm:p-6">
          <h2 className="text-[16px] font-semibold tracking-[-0.01em]">Ready to deploy?</h2>
          <p className="mt-1 text-[13px] text-muted">feeOS checks three things before it creates a project wallet for {trialFlow?.name || "your coin"}.</p>
          <ul className="mt-5 divide-y divide-line rounded-[14px] border border-line">
            <Check
              ok={supportsAutomation}
              title={supportsAutomation ? "The worker runs every step of your flow" : "Save a flow"}
              body={
                supportsAutomation
                  ? `${flowSummary}. Buybacks, swaps, liquidity and holder rewards run on their own, each simulated before it is sent.`
                  : "Save a flow for this coin in Flow Studio first."
              }
              action={!supportsAutomation && <Link href="/flow"><Button size="sm">Open Flow Studio</Button></Link>}
            />
            <Check
              ok={!!trial}
              title="One real run of this version"
              body={trial ? "Completed and recorded on-chain." : "Run your saved flow once with your own wallet, so you see exactly what the worker will do."}
              action={!trial && <Button size="sm" disabled={!supportsAutomation || busy} onClick={() => setTrialOpen(true)}>Run it once</Button>}
            />
            <Check
              ok={claimThreshold !== null}
              title="Claim threshold"
              body="The worker claims once at least this much has built up. Lower claims more often and spends more on network fees."
              action={
                <Input
                  className="w-[132px]"
                  value={threshold}
                  inputMode="decimal"
                  suffix="SOL"
                  mono
                  aria-label="Claim threshold in SOL"
                  onChange={(event) => setThreshold(event.target.value.replace(/[^0-9.]/g, ""))}
                />
              }
            />
          </ul>
          {claimThreshold === null && <p className="mt-2 text-[12.5px] text-neg">Pick a threshold between 0.002 and 1 SOL.</p>}
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <Button
              variant="primary"
              size="lg"
              loading={busy}
              disabled={!status.ready || !trial || claimThreshold === null || !supportsAutomation}
              onClick={() => void perform(async () => { if (api && claimThreshold !== null) await api.provisionAutomation(mint, trial, claimThreshold); })}
            >Create project wallet</Button>
            <span className="text-[12.5px] text-muted">
              {!status.ready ? "Automation is paused on feeOS right now. Your flow still runs manually." : "Free to create. Nothing is redirected until you sign the lock later."}
            </span>
          </div>
        </Card>
      )}
      {deployment && (
        <Card className="space-y-4 p-5">
          <div className="flex justify-between gap-4">
            <h2 className="flex items-center gap-2 font-semibold">{deployment.state !== "cancelled" && <Lock className="size-4 text-muted" />}{deployment.state === "cancelled" ? "Cancelled split" : "Locked split"} · version {deployment.flowVersion}</h2>
            <Badge tone={deployment.state === "active" && !deployment.paused ? "pos" : "warn"}>
              {deployment.state === "active"
                ? deployment.paused ? "Paused" : "Deployed"
                : deployment.state === "blocked" ? "Needs review" : deployment.state === "cancelled" ? "Cancelled" : "Setup"}
            </Badge>
          </div>
          <ul className="space-y-2 text-sm">
            {deployment.legs.map((leg) => (
              <li key={leg.address} className="flex flex-wrap justify-between gap-x-4">
                <span>{leg.label} <span className="mono text-muted" title={leg.address}>{short(leg.address)}</span></span>
                <span>{leg.bps / 100}%</span>
              </li>
            ))}
          </ul>
          <p className="text-sm text-muted">Claims from {sol(deployment.minimumClaimLamports)} · Up to {sol(deployment.maximumPayoutLamports)} per payout</p>
          <div className="space-y-1">
            <h3 className="text-sm font-medium">feeOS-managed project wallet</h3>
            <div className="flex flex-wrap items-center gap-2">
              <code className="break-all text-xs">{deployment.projectWallet}</code>
              <CopyButton text={deployment.projectWallet} />
            </div>
          </div>
          {deployment.note && <p role="status" className="text-sm text-warn">{deployment.note}</p>}
          {(deployment.state === "active" || deployment.state === "blocked") && (
            <div className="space-y-2 border-t border-line pt-4 text-sm">
              <p>Waiting to be paid: {sol((BigInt(deployment.creditLamports) + BigInt(deployment.carriedLamports)).toString())}
                {deployment.gasLamports !== null && <> · Gas: {sol(deployment.gasLamports)}</>}
              </p>
              <p className="text-muted">The wallet keeps {sol(deployment.gasTargetLamports)} for network fees. Any SOL above that and above what is owed is paid through the split. A destination that cannot yet receive a very small amount has it carried to the next payout.</p>
              {deployment.lowGas && (
                <p role="alert" className="text-warn">
                  Gas is low. Send SOL to the project wallet to bring its gas back to {sol(deployment.gasTargetLamports)}. Until then, network fees are taken from claimed fees so payouts keep running.
                </p>
              )}
            </div>
          )}
          {deployment.state === "cancelled" && (
            <p className="text-sm text-muted">
              {deployment.refundedAt
                ? "The project wallet balance was returned to your wallet. You can start a new deployment above."
                : "The worker is returning the project wallet balance to your wallet."}
            </p>
          )}
          {setup && (
            <div className="space-y-3 border-t border-line pt-4">
              <p className="text-sm">Fund the project wallet with {sol(setup.fundingLamports)} for network costs. Finalized balance is {sol(setup.balanceLamports)}.</p>
              <ol className="space-y-2 rounded-[12px] border border-line p-3.5 text-[13px]">
                {[
                  { n: 1, done: nextStep !== "create", title: "Create the fee share on Pump", body: "Sets up fee sharing for your coin. Fees still go to your own wallet after this step, so nothing is redirected yet." },
                  { n: 2, done: !!setup.redirected, title: "Redirect fees to the project wallet", body: "Pump sends 100% of this coin’s creator fees to the project wallet. This is the permanent step. The payout split stays fixed after deployment." },
                ].map((item) => (
                  <li key={item.n} className="flex gap-2.5">
                    <span className={cn("mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold", item.done ? "bg-orange text-white" : item.n === (nextStep === "lock" ? 2 : 1) ? "border-2 border-orange text-orange" : "border border-line-strong text-muted")}>
                      {item.done ? <CheckIcon className="size-3" strokeWidth={3} /> : item.n}
                    </span>
                    <span><span className="font-medium">{item.title}.</span> <span className="text-muted">{item.body}</span></span>
                  </li>
                ))}
              </ol>
              {(nextStep === "lock" || setup.redirected) && (
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" className="mt-1" checked={confirm} onChange={(event) => setConfirm(event.target.checked)} />
                  I approve this split and the permanent redirect to the project wallet.
                </label>
              )}
              {submitted && (
                <p className="text-sm text-muted">
                  {submitted.acknowledged ? `Waiting for the ${submitted.step === "create" ? "fee share" : "redirect"} to finalize. This page updates by itself. ` : "Submission is unconfirmed. Check its status before continuing. "}
                  <a className="text-orange underline" href={solscanTx(submitted.signature)} target="_blank" rel="noreferrer">View transaction</a>
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button loading={busy} onClick={() => void perform(async () => undefined)}>Check status</Button>
                {nextStep && !setup.redirected && (
                  <Button
                    variant="primary"
                    loading={busy}
                    disabled={!status.ready || !funded || (nextStep === "lock" && !confirm)}
                    onClick={() => void perform(async () => {
                      if (!api) return;
                      const prepared = await api.prepareAutomation(mint, nextStep, deployment.projectWallet);
                      const [wire] = await sign([prepared.unsignedTransactionBase64]);
                      setSubmitted({ ...(await api.submitAutomation(mint, nextStep, wire)), step: nextStep });
                    })}
                  >{nextStep === "create" ? "Step 1: Set up Pump fee sharing" : "Step 2: Sign permanent redirect"}</Button>
                )}
                {!setup.redirected && (
                  <Button
                    loading={busy}
                    onClick={() => {
                      if (!window.confirm("Cancel this setup? The project wallet balance is returned to your wallet.")) return;
                      void perform(async () => { await api?.cancelAutomation(mint); });
                    }}
                  >Cancel setup</Button>
                )}
                {setup.redirected && (
                  <Button
                    variant="primary"
                    loading={busy}
                    disabled={!status.ready || !funded || !confirm}
                    onClick={() => void perform(async () => { await api?.activateAutomation(mint, deployment.projectWallet); })}
                  >Permanently deploy</Button>
                )}
              </div>
            </div>
          )}
        </Card>
      )}
      <RunDialog open={trialOpen} onClose={() => {
        setTrialOpen(false);
        void perform(async () => undefined);
      }} />
    </div>
  );
}

export default function AutomationPage() {
  const { loading, session } = useSession();
  if (loading) return <Skeleton className="h-64 w-full" />;
  if (!session) return <Welcome />;
  return <AutomationWorkspace key={session.wallet} />;
}

// Shown before a creator has a flow: what automation does and the one thing to do first.
function AutomationIntro() {
  const steps = [
    { icon: <Workflow />, title: "Design and run once", body: "Save a flow in Flow Studio and run it once with your own wallet, so you see exactly what will happen." },
    { icon: <Wallet />, title: "Fund a project wallet", body: "feeOS creates a wallet for your coin. You send 0.05 SOL for network fees and redirect your Pump fees to it." },
    { icon: <Repeat2 />, title: "It runs on its own", body: "Whenever enough fees build up, the worker claims them and runs every step of your split. No more manual runs." },
  ];
  return (
    <Card className="relative overflow-hidden p-6 sm:p-8">
      <div className="pointer-events-none absolute -right-24 -top-28 size-72 rounded-full bg-orange/10 blur-3xl" />
      <div className="relative">
        <span className="glass-orange flex size-11 items-center justify-center rounded-[14px] text-white [&>svg]:relative [&>svg]:z-[1] [&>svg]:size-5"><Rocket /></span>
        <h2 className="mt-4 text-[22px] font-semibold tracking-[-0.025em]">Set it once. It routes forever.</h2>
        <p className="mt-1.5 max-w-[560px] text-[14px] leading-6 text-muted">
          Automation hands a flow you have already tested to the feeOS worker. Start by designing your flow; this page walks you through the rest when you are ready.
        </p>
        <ol className="mt-6 grid gap-3 sm:grid-cols-3">
          {steps.map((step, i) => (
            <li key={step.title} className="rounded-[16px] border border-line bg-surface-2 p-4">
              <div className="flex items-center gap-2">
                <span className="flex size-8 items-center justify-center rounded-[10px] bg-orange-soft text-orange [&>svg]:size-4">{step.icon}</span>
                <span className="mono text-[11.5px] text-faint">0{i + 1}</span>
              </div>
              <div className="mt-3 text-[14px] font-semibold">{step.title}</div>
              <p className="mt-1 text-[12.5px] leading-5 text-muted">{step.body}</p>
            </li>
          ))}
        </ol>
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <Link href="/flow"><Button variant="primary" size="lg">Design your flow <ArrowRight className="size-4" /></Button></Link>
          <Link href="/docs" className="text-[13px] font-medium text-muted hover:text-fg">How automation works</Link>
        </div>
      </div>
    </Card>
  );
}
