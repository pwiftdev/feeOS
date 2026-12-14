"use client";

import { useState } from "react";
import Link from "next/link";
import { Plus, Zap, Clock, Gauge, ArrowDownLeft, Play, Trash, Workflow, LoaderCircle } from "lucide-react";
import { Badge, Button, Card, CardHeader, Empty, Field, Input, Modal, PageHeader, Segmented, Select, Switch, Tooltip } from "@/components/ui";
import { useApp, useProject, mainVault } from "@/store/useApp";
import type { Automation } from "@/lib/types";
import { cn, fmt, timeAgo } from "@/lib/format";
import { toast } from "@/store/useToast";
import { TxTable } from "@/components/tx";

const TRIGGER: Record<Automation["trigger"], { icon: React.ReactNode; label: (a: Automation) => string }> = {
  on_deposit: { icon: <ArrowDownLeft />, label: (a) => `On every deposit${a.threshold ? ` ≥ ${a.threshold} SOL` : ""}` },
  schedule: { icon: <Clock />, label: (a) => `Runs ${a.schedule}` },
  threshold: { icon: <Gauge />, label: (a) => `When treasury < ${a.threshold} SOL` },
};

function NewAutomationModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data } = useProject();
  const add = useApp((s) => s.addAutomation);
  const [name, setName] = useState("");
  const [trigger, setTrigger] = useState<Automation["trigger"]>("schedule");
  const [schedule, setSchedule] = useState<NonNullable<Automation["schedule"]>>("daily");
  const [threshold, setThreshold] = useState("5");
  const [wf, setWf] = useState(data.workflows[0]?.id ?? "");
  return (
    <Modal
      open={open}
      onClose={onClose}
      width={480}
      title="New automation"
      subtitle="Choose when a workflow executes against its vault."
      icon={<span className="glass-orange size-10 rounded-[12px] flex items-center justify-center text-white"><Zap className="size-4 relative z-[1]" /></span>}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!name.trim() || !wf}
            onClick={() => {
              add({ name: name.trim(), workflowId: wf, trigger, schedule: trigger === "schedule" ? schedule : undefined, threshold: trigger !== "schedule" ? +threshold || 0 : undefined, enabled: true });
              toast.success("Automation created", name.trim());
              setName("");
              onClose();
            }}
          >
            Create automation
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Name">
          <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Friday treasury sweep" maxLength={40} />
        </Field>
        <Field label="Workflow">
          <Select value={wf} onChange={(e) => setWf(e.target.value)}>
            {data.workflows.map((w) => (
              <option key={w.id} value={w.id}>{w.name} {w.status === "draft" ? "(draft)" : ""}</option>
            ))}
          </Select>
        </Field>
        <Field label="Trigger">
          <Segmented layoutId="trig" value={trigger} onChange={setTrigger} options={[{ value: "on_deposit", label: "On deposit" }, { value: "schedule", label: "Schedule" }, { value: "threshold", label: "Threshold" }]} />
        </Field>
        {trigger === "schedule" ? (
          <Field label="Cadence">
            <Segmented layoutId="cad" value={schedule} onChange={setSchedule} options={[{ value: "hourly", label: "Hourly" }, { value: "daily", label: "Daily" }, { value: "weekly", label: "Weekly" }]} />
          </Field>
        ) : (
          <Field label={trigger === "on_deposit" ? "Minimum deposit" : "Treasury balance below"}>
            <Input type="number" mono value={threshold} onChange={(e) => setThreshold(e.target.value)} suffix="SOL" />
          </Field>
        )}
      </div>
    </Modal>
  );
}

export default function AutomationsPage() {
  const { data } = useProject();
  const toggle = useApp((s) => s.toggleAutomation);
  const remove = useApp((s) => s.removeAutomation);
  const execute = useApp((s) => s.executeDistribution);
  const [newOpen, setNewOpen] = useState(false);
  const [running, setRunning] = useState<string | null>(null);
  const vault = mainVault(data);
  const execTx = data.transactions.filter((t) => t.type === "distribution" || t.type === "liquidity" || t.type === "swap");

  const runNow = (a: Automation) => {
    const wf = data.workflows.find((w) => w.id === a.workflowId);
    if (!wf || wf.status !== "active") return toast.error("Workflow not published", "Publish the workflow in Flow Studio before running it.");
    const amount = +Math.min(vault.balance, vault.pending > 0 ? vault.pending : 5).toFixed(4);
    if (amount <= 0) return toast.error("Vault is empty", "Deposit funds into the main vault first.");
    setRunning(a.id);
    setTimeout(() => {
      const r = execute(wf.id, amount, a.name);
      setRunning(null);
      r.ok ? toast.success("Automation executed", r.message) : toast.error("Execution failed", r.message);
    }, 1100);
  };

  return (
    <div>
      <PageHeader
        title="Automations"
        subtitle="Triggers that execute your workflows without manual intervention."
        actions={
          <Button variant="primary" onClick={() => setNewOpen(true)}>
            <Plus className="size-4" /> New automation
          </Button>
        }
      />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {data.automations.map((a) => {
          const wf = data.workflows.find((w) => w.id === a.workflowId);
          const t = TRIGGER[a.trigger];
          return (
            <div key={a.id} className={cn("card p-5 transition-opacity", !a.enabled && "opacity-70")}>
              <div className="flex items-start gap-3">
                <span className={cn("size-10 rounded-[12px] flex items-center justify-center [&>svg]:size-[18px] relative", a.enabled ? "glass-orange text-white [&>svg]:z-[1]" : "icon-glass text-muted")}>{t.icon}</span>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[14.5px] font-semibold tracking-[-0.01em] truncate">{a.name}</span>
                    <Badge tone={a.enabled ? "pos" : "neutral"} dot>{a.enabled ? "Active" : "Paused"}</Badge>
                  </div>
                  <div className="text-[12.5px] text-muted mt-0.5">{t.label(a)}</div>
                </div>
                <Switch checked={a.enabled} onChange={() => { toggle(a.id); toast.info(a.enabled ? "Automation paused" : "Automation enabled", a.name); }} label={`Toggle ${a.name}`} />
              </div>
              <div className="mt-4 grid grid-cols-3 gap-3 text-[12px]">
                <div>
                  <div className="text-muted">Runs</div>
                  <div className="mono text-[14px] font-medium mt-0.5">{fmt(a.runs, 0)}</div>
                </div>
                <div>
                  <div className="text-muted">Success</div>
                  <div className="mono text-[14px] font-medium mt-0.5 text-pos">{fmt(a.successRate, 1)}%</div>
                </div>
                <div>
                  <div className="text-muted">Last run</div>
                  <div className="text-[13px] font-medium mt-0.5">{a.lastRun ? timeAgo(a.lastRun) : "Never"}</div>
                </div>
              </div>
              <div className="mt-4 pt-4 border-t border-line flex items-center gap-2">
                {wf ? (
                  <Link href={`/flow-studio?wf=${wf.id}`} className="flex items-center gap-1.5 text-[12.5px] text-fg-2 hover:text-orange min-w-0">
                    <Workflow className="size-3.5 text-faint shrink-0" /> <span className="truncate">{wf.name}</span>
                  </Link>
                ) : (
                  <span className="text-[12.5px] text-faint">Workflow removed</span>
                )}
                <div className="flex-1" />
                <Tooltip content="Delete automation">
                  <button onClick={() => { remove(a.id); toast.success("Automation deleted", a.name); }} className="press p-1.5 rounded-lg text-muted hover:text-neg hover:bg-neg-soft" aria-label="Delete automation">
                    <Trash className="size-3.5" />
                  </button>
                </Tooltip>
                <Button size="sm" disabled={!a.enabled || running === a.id} onClick={() => runNow(a)}>
                  {running === a.id ? <LoaderCircle className="size-3.5 animate-spin" /> : <Play className="size-3.5" />} Run now
                </Button>
              </div>
            </div>
          );
        })}
      </div>
      {data.automations.length === 0 && (
        <Card>
          <Empty icon={<Zap />} title="No automations yet" body="Automations execute your published workflows on deposits, schedules or thresholds." action={<Button variant="primary" onClick={() => setNewOpen(true)}><Plus className="size-4" /> New automation</Button>} />
        </Card>
      )}
      <Card className="mt-4 overflow-hidden">
        <CardHeader title="Execution log" subtitle={`${fmt(data.executions, 0)} successful executions · Run now distributes the vault's pending balance (demo ledger)`} className="pb-3" />
        <TxTable transactions={execTx} pageSize={8} />
      </Card>
      <NewAutomationModal open={newOpen} onClose={() => setNewOpen(false)} />
    </div>
  );
}
