"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowLeft, ArrowRight, Check, CircleCheck, LoaderCircle, Plus, ShieldCheck, Sparkles, X } from "lucide-react";
import { useApp, type WalletProvider } from "@/store/useApp";
import { Badge, Button, Field, Input, LogoMark, Modal, TokenAvatar } from "../ui";
import { TEMPLATES } from "@/lib/templates";
import { cn } from "@/lib/format";
import { toast } from "@/store/useToast";

const WALLETS: { name: Exclude<WalletProvider, "Demo">; color: string }[] = [
  { name: "Phantom", color: "linear-gradient(135deg,#ab9ff2,#7b6cf6)" },
  { name: "Solflare", color: "linear-gradient(135deg,#ffd35c,#fc7b2a)" },
  { name: "Backpack", color: "linear-gradient(135deg,#ff6b6b,#e33e3e)" },
];

function WalletIcon({ name, color }: { name: string; color: string }) {
  return (
    <span className="size-9 rounded-[11px] flex items-center justify-center text-white font-semibold text-[15px] shadow-[inset_0_1px_0_rgba(255,255,255,0.35)]" style={{ background: color }}>
      {name[0]}
    </span>
  );
}

export function WalletConnectModal({ open, onClose, onConnected }: { open: boolean; onClose: () => void; onConnected: (demo: boolean) => void }) {
  const connect = useApp((s) => s.connectWallet);
  const [pending, setPending] = useState<string | null>(null);
  const [stage, setStage] = useState<"idle" | "opening" | "approve" | "done">("idle");

  useEffect(() => {
    if (!open) {
      setPending(null);
      setStage("idle");
    }
  }, [open]);

  const start = (w: Exclude<WalletProvider, "Demo">) => {
    setPending(w);
    setStage("opening");
    setTimeout(() => setStage("approve"), 700);
    setTimeout(() => setStage("done"), 1700);
    setTimeout(() => {
      connect(w);
      toast.success(`${w} connected`, "Simulated connection — no signature was requested.");
      onConnected(false);
    }, 2300);
  };

  return (
    <Modal open={open} onClose={() => stage === "idle" && onClose()} width={420} bare>
      <div className="relative overflow-hidden">
        <div className="absolute inset-x-0 top-0 h-48 ambient-orange pointer-events-none" />
        <button onClick={onClose} className="absolute top-4 right-4 z-10 p-1.5 rounded-lg text-muted hover:text-fg hover:bg-hover" aria-label="Close">
          <X className="size-4" />
        </button>
        <div className="relative px-7 pt-9 pb-6 text-center">
          <motion.div initial={{ scale: 0.85, rotate: -6, opacity: 0 }} animate={{ scale: 1, rotate: 0, opacity: 1 }} transition={{ type: "spring", stiffness: 260, damping: 18 }} className="mx-auto w-fit">
            <LogoMark size={76} className="drop-shadow-[0_12px_24px_rgba(217,58,10,0.35)]" />
          </motion.div>
          <h2 className="mt-5 text-[22px] font-semibold tracking-[-0.03em]">Explore feeOS in demo mode</h2>
          <p className="text-[13.5px] text-muted mt-1.5">Try a simulated wallet connection or open the demo workspace.</p>
        </div>
        <div className="relative px-5 pb-3 space-y-2">
          <AnimatePresence mode="wait">
            {stage === "idle" ? (
              <motion.div key="list" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="space-y-2">
                {WALLETS.map((w) => (
                  <button
                    key={w.name}
                    onClick={() => start(w.name)}
                    className="press w-full flex items-center gap-3 p-2.5 pr-4 rounded-[14px] border border-line bg-surface hover:border-line-strong hover:bg-hover transition-colors"
                  >
                    <WalletIcon name={w.name} color={w.color} />
                    <span className="flex-1 text-left text-[14px] font-medium">{w.name}</span>
                    <span className="text-[12px] text-muted">Simulate</span>
                  </button>
                ))}
              </motion.div>
            ) : (
              <motion.div key="pending" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="rounded-[16px] border border-line bg-surface-2 p-5 text-center">
                <div className="mx-auto w-fit">
                  <WalletIcon name={pending ?? "W"} color={WALLETS.find((w) => w.name === pending)?.color ?? "#999"} />
                </div>
                <div className="mt-3 text-[14px] font-medium">
                  {stage === "opening" ? `Opening ${pending}…` : stage === "approve" ? "Approve the connection" : "Connected"}
                </div>
                <div className="text-[12.5px] text-muted mt-1">{stage === "done" ? "Loading your projects" : "Simulated — feeOS never asks for private keys or seed phrases."}</div>
                <div className="mt-4 flex justify-center">
                  {stage === "done" ? (
                    <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: "spring", stiffness: 400, damping: 16 }}>
                      <CircleCheck className="size-6 text-pos" />
                    </motion.span>
                  ) : (
                    <LoaderCircle className="size-5 text-orange animate-spin" />
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        <div className="relative px-5 pb-5 pt-2">
          <div className="flex items-center gap-3 my-2">
            <div className="h-px flex-1 bg-line" />
            <span className="text-[11.5px] text-faint">or</span>
            <div className="h-px flex-1 bg-line" />
          </div>
          <Button
            variant="dark"
            size="lg"
            className="w-full justify-center"
            disabled={stage !== "idle"}
            onClick={() => {
              connect("Demo");
              toast.success("Demo workspace ready", "Explore feeOS with simulated data.");
              onConnected(true);
            }}
          >
            <Sparkles className="size-4" />
            Explore demo
          </Button>
          <p className="flex items-center justify-center gap-1.5 text-[11.5px] text-faint mt-3">
            <ShieldCheck className="size-3.5" /> No transactions or signatures are requested in this prototype.
          </p>
        </div>
      </div>
    </Modal>
  );
}

const SOURCES = [
  { key: "Pump.fun", detail: "Creator fees · PumpSwap", available: true },
  { key: "Tech.fun", detail: "Creator rewards", available: true },
  { key: "Bags", detail: "Creator royalties", available: true },
  { key: "LP fees", detail: "Meteora / Raydium positions", available: true },
  { key: "Manual deposit", detail: "Send SOL or USDC directly", available: true },
  { key: "Protocol revenue", detail: "Program fee accounts", available: false },
];

export function OnboardingModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const projects = useApp((s) => s.projects);
  const switchProject = useApp((s) => s.switchProject);
  const createProject = useApp((s) => s.createProject);
  const createWorkflow = useApp((s) => s.createWorkflow);
  const complete = useApp((s) => s.completeOnboarding);
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [projectId, setProjectId] = useState<string>("p_feeos");
  const [newName, setNewName] = useState("");
  const [newTicker, setNewTicker] = useState("");
  const [sources, setSources] = useState<string[]>(["Pump.fun", "Manual deposit"]);
  const [template, setTemplate] = useState("dev-first");

  const isNew = projectId === "__new";
  const canNext = step === 0 ? (!isNew || (newName.trim() && newTicker.trim())) : step === 1 ? sources.length > 0 : true;

  const finish = () => {
    if (isNew) {
      createProject({ name: newName.trim(), ticker: newTicker.trim(), templateId: template, sources });
      complete();
      onClose();
      toast.success("Workspace created", "Your first workflow is ready to configure.");
      router.push("/flow-studio");
      return;
    }
    switchProject(projectId);
    const t = TEMPLATES.find((x) => x.id === template)!;
    const wf = createWorkflow(template, template === "custom" ? "My First Workflow" : t.name);
    complete();
    onClose();
    toast.success("Workflow created", `${wf.name} was added as a draft.`);
    router.push(`/flow-studio?wf=${wf.id}`);
  };

  const steps = ["Select your project", "Configure revenue sources", "Build your first workflow"];

  return (
    <Modal open={open} onClose={onClose} width={680} bare>
      <div className="flex min-h-[480px]">
        <div className="hidden sm:flex w-[210px] shrink-0 flex-col bg-sunken border-r border-line p-5">
          <div className="flex items-center gap-2">
            <LogoMark size={24} />
            <span className="font-bold tracking-[-0.04em] text-[16px]">feeOS</span>
          </div>
          <div className="mt-8 space-y-1">
            {steps.map((s, i) => (
              <div key={s} className={cn("flex items-center gap-2.5 py-2 text-[13px]", i === step ? "text-fg font-medium" : i < step ? "text-fg-2" : "text-faint")}>
                <span
                  className={cn(
                    "size-6 rounded-full flex items-center justify-center text-[11.5px] font-semibold border transition-colors",
                    i < step ? "bg-orange border-orange text-white" : i === step ? "border-orange text-orange bg-surface" : "border-line-strong text-faint",
                  )}
                >
                  {i < step ? <Check className="size-3.5" /> : i + 1}
                </span>
                {s}
              </div>
            ))}
          </div>
          <div className="mt-auto text-[11.5px] text-faint leading-relaxed">You can change everything later in Settings and Flow Studio.</div>
        </div>
        <div className="flex-1 flex flex-col min-w-0">
          <div className="flex items-center justify-between px-6 pt-5">
            <span className="text-[12px] text-muted">
              Step {step + 1} of 3
            </span>
            <button onClick={onClose} className="p-1.5 -mr-2 rounded-lg text-muted hover:text-fg hover:bg-hover" aria-label="Close">
              <X className="size-4" />
            </button>
          </div>
          <div className="flex-1 px-6 pb-4 overflow-y-auto">
            <AnimatePresence mode="wait">
              <motion.div key={step} initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -12 }} transition={{ duration: 0.2 }}>
                <h2 className="text-[20px] font-semibold tracking-[-0.03em] mt-1">{steps[step]}</h2>
                {step === 0 && (
                  <>
                    <p className="text-[13px] text-muted mt-1">We found {projects.length} tokens created by this wallet (simulated).</p>
                    <div className="mt-4 space-y-2">
                      {projects.map((p) => (
                        <button
                          key={p.id}
                          onClick={() => setProjectId(p.id)}
                          className={cn("press w-full flex items-center gap-3 p-3 rounded-[14px] border text-left transition-colors", projectId === p.id ? "border-orange bg-orange-soft/50" : "border-line hover:border-line-strong")}
                        >
                          <TokenAvatar name={p.name} hue={p.hue} size={34} isFeeOS={p.id === "p_feeos"} />
                          <span className="flex-1 min-w-0">
                            <span className="block text-[14px] font-medium">{p.name}</span>
                            <span className="block mono text-[12px] text-muted">${p.ticker} · {p.mint.slice(0, 6)}…{p.mint.slice(-4)}</span>
                          </span>
                          <span className={cn("size-5 rounded-full border flex items-center justify-center", projectId === p.id ? "bg-orange border-orange" : "border-line-strong")}>
                            {projectId === p.id && <Check className="size-3 text-white" />}
                          </span>
                        </button>
                      ))}
                      <button
                        onClick={() => setProjectId("__new")}
                        className={cn("press w-full flex items-center gap-3 p-3 rounded-[14px] border border-dashed text-left transition-colors", isNew ? "border-orange bg-orange-soft/40" : "border-line-strong hover:bg-hover")}
                      >
                        <span className="size-[34px] rounded-[10px] bg-sunken flex items-center justify-center text-muted">
                          <Plus className="size-4" />
                        </span>
                        <span className="text-[14px] font-medium">Register another token</span>
                      </button>
                      {isNew && (
                        <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} className="grid grid-cols-[1fr_130px] gap-3 pt-2">
                          <Field label="Project name">
                            <Input autoFocus value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Nova" maxLength={28} />
                          </Field>
                          <Field label="Ticker">
                            <Input value={newTicker} onChange={(e) => setNewTicker(e.target.value.toUpperCase())} prefix="$" mono placeholder="NOVA" maxLength={8} />
                          </Field>
                        </motion.div>
                      )}
                    </div>
                  </>
                )}
                {step === 1 && (
                  <>
                    <p className="text-[13px] text-muted mt-1">Choose where revenue comes from. Each source deposits into your feeOS vault.</p>
                    <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {SOURCES.map((s) => {
                        const on = sources.includes(s.key);
                        return (
                          <button
                            key={s.key}
                            disabled={!s.available}
                            onClick={() => setSources((v) => (on ? v.filter((x) => x !== s.key) : [...v, s.key]))}
                            className={cn(
                              "press flex items-start gap-3 p-3 rounded-[14px] border text-left transition-colors disabled:opacity-55 disabled:cursor-not-allowed",
                              on ? "border-orange bg-orange-soft/50" : "border-line hover:border-line-strong",
                            )}
                          >
                            <span className={cn("mt-0.5 size-[18px] rounded-[6px] border flex items-center justify-center shrink-0", on ? "bg-orange border-orange" : "border-line-strong")}>
                              {on && <Check className="size-3 text-white" />}
                            </span>
                            <span className="min-w-0">
                              <span className="flex items-center gap-2 text-[13.5px] font-medium">
                                {s.key} {!s.available && <Badge>Planned</Badge>}
                              </span>
                              <span className="block text-[12px] text-muted mt-0.5">{s.detail}</span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}
                {step === 2 && (
                  <>
                    <p className="text-[13px] text-muted mt-1">Start from a template. You’ll fine-tune it in Flow Studio.</p>
                    <div className="mt-4 space-y-2">
                      {TEMPLATES.filter((t) => ["basic", "dev-first", "liquidity", "community", "custom"].includes(t.id)).map((t) => (
                        <button
                          key={t.id}
                          onClick={() => setTemplate(t.id)}
                          className={cn("press w-full flex items-center gap-4 p-3 rounded-[14px] border text-left transition-colors", template === t.id ? "border-orange bg-orange-soft/50" : "border-line hover:border-line-strong")}
                        >
                          <span className="flex-1 min-w-0">
                            <span className="block text-[13.5px] font-medium">{t.name}</span>
                            <span className="block text-[12px] text-muted mt-0.5 truncate">{t.description}</span>
                          </span>
                          <span className="flex h-1.5 w-28 rounded-full overflow-hidden bg-sunken shrink-0">
                            {t.allocation.map((a, i) => (
                              <span key={a.label} style={{ width: `${a.pct}%`, background: ["#ff571a", "#ffab42", "#d93a0a", "#670f26"][i] }} />
                            ))}
                          </span>
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </motion.div>
            </AnimatePresence>
          </div>
          <div className="flex items-center justify-between gap-2 px-6 py-4 border-t border-line">
            <Button variant="ghost" onClick={() => (step === 0 ? onClose() : setStep(step - 1))}>
              {step === 0 ? "Skip for now" : (
                <>
                  <ArrowLeft className="size-4" /> Back
                </>
              )}
            </Button>
            <Button variant="primary" disabled={!canNext} onClick={() => (step < 2 ? setStep(step + 1) : finish())}>
              {step < 2 ? "Continue" : "Open Flow Studio"}
              <ArrowRight className="size-4" />
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
