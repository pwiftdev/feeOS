"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Lock, LockOpen, Plus, Info, ShieldCheck, CalendarClock, Check, Workflow, TriangleExclamationPoint } from "lucide-react";
import { Badge, Button, Card, CardHeader, Empty, Field, Input, Modal, PageHeader, Segmented, Select } from "@/components/ui";
import { useApp, useProject, commitmentRemaining, mainVault } from "@/store/useApp";
import { mainSplit } from "@/components/derive";
import { cn, dateFmt, fmt, DAY } from "@/lib/format";
import { toast } from "@/store/useToast";
import type { Commitment } from "@/lib/types";

function Ring({ pct, size = 64 }: { pct: number; size?: number }) {
  const r = (size - 8) / 2;
  const c = 2 * Math.PI * r;
  return (
    <svg width={size} height={size} className="-rotate-90">
      <circle cx={size / 2} cy={size / 2} r={r} stroke="var(--bg-sunken)" strokeWidth={6} fill="none" />
      <circle cx={size / 2} cy={size / 2} r={r} stroke="url(#ringg)" strokeWidth={6} fill="none" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - pct)} style={{ transition: "stroke-dashoffset 600ms" }} />
      <defs>
        <linearGradient id="ringg" x1="0" x2="1">
          <stop offset="0%" stopColor="#ffab42" />
          <stop offset="100%" stopColor="#ff571a" />
        </linearGradient>
      </defs>
    </svg>
  );
}

const toInputDate = (t: number) => new Date(t - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

function CommitmentModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data } = useProject();
  const add = useApp((s) => s.addCommitment);
  const split = mainSplit(data);
  const vault = mainVault(data);
  const taken = new Set(data.commitments.filter((c) => commitmentRemaining(c).end > Date.now()).map((c) => c.recipientId));
  const options = (split?.data.outputs ?? []).filter((o) => o.recipientId && !taken.has(o.recipientId));
  const [rid, setRid] = useState("");
  const [pct, setPct] = useState("");
  const [dur, setDur] = useState("180");
  const [customDur, setCustomDur] = useState("120");
  const [start, setStart] = useState(toInputDate(Date.now()));
  const [ack, setAck] = useState(false);
  useEffect(() => {
    if (open) {
      const first = options[0];
      setRid(first?.recipientId ?? data.recipients[0]?.id ?? "");
      setPct(String(first?.pct ?? 10));
      setDur("180");
      setStart(toInputDate(Date.now()));
      setAck(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const out = split?.data.outputs?.find((o) => o.recipientId === rid);
  const rec = data.recipients.find((r) => r.id === rid);
  const days = dur === "custom" ? Math.max(1, +customDur || 0) : +dur;
  const startTs = new Date(start + "T00:00:00").getTime();
  const isToday = toInputDate(startTs) === toInputDate(Date.now());
  const effectiveStart = isToday ? Date.now() : startTs;
  const end = effectiveStart + days * DAY;
  const p = +pct;
  const pctOk = Number.isFinite(p) && p > 0 && p <= 100;
  const mismatch = out && pctOk && Math.abs(out.pct - p) > 0.001;
  const valid = rid && pctOk && days > 0 && startTs >= new Date(toInputDate(Date.now()) + "T00:00:00").getTime() && ack;

  return (
    <Modal
      open={open}
      onClose={onClose}
      width={540}
      title="Create revenue commitment"
      subtitle="Publicly lock an allocation rule for a fixed period."
      icon={<span className="glass-orange size-10 rounded-[12px] flex items-center justify-center text-white"><Lock className="size-4 relative z-[1]" /></span>}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!valid}
            onClick={() => {
              add({ label: `${out?.label ?? rec?.name ?? "Allocation"} allocation`, recipientId: rid, pct: p, durationDays: days, startDate: effectiveStart, status: isToday ? "locked" : "scheduled", vaultId: vault.id });
              toast.success(isToday ? "Commitment locked" : "Commitment scheduled", `${p}% to ${rec?.name} for ${days} days`);
              useApp.getState().notify({ title: "Commitment created", body: `${p}% to ${rec?.name} until ${dateFmt(end)}.`, kind: "info" });
              onClose();
            }}
          >
            <Lock className="size-3.5" /> {isToday ? "Lock commitment" : "Schedule commitment"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-[1fr_130px] gap-3">
          <Field label="Destination">
            <Select
              value={rid}
              onChange={(e) => {
                setRid(e.target.value);
                const o = split?.data.outputs?.find((x) => x.recipientId === e.target.value);
                if (o) setPct(String(o.pct));
              }}
            >
              {data.recipients.filter((r) => !taken.has(r.id)).map((r) => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </Select>
          </Field>
          <Field label="Allocation">
            <Input type="number" mono value={pct} onChange={(e) => setPct(e.target.value)} suffix="%" invalid={!!pct && !pctOk} />
          </Field>
        </div>
        {mismatch && (
          <div className="flex gap-2 rounded-[12px] bg-warn-soft border border-warn/20 p-3 text-[12px] text-fg-2">
            <TriangleExclamationPoint className="size-3.5 text-warn mt-0.5 shrink-0" />
            Main Revenue Flow currently allocates {out!.pct}% to {out!.label}. You will need to publish a flow with exactly {p}% before further changes are accepted.
          </div>
        )}
        {!out && rid && (
          <div className="flex gap-2 rounded-[12px] bg-warn-soft border border-warn/20 p-3 text-[12px] text-fg-2">
            <TriangleExclamationPoint className="size-3.5 text-warn mt-0.5 shrink-0" />
            {rec?.name} is not an output of Main Revenue Flow yet. Add it in Flow Studio to satisfy this commitment.
          </div>
        )}
        <Field label="Duration">
          <Segmented layoutId="dur" value={dur} onChange={setDur} options={[{ value: "30", label: "30d" }, { value: "90", label: "90d" }, { value: "180", label: "180d" }, { value: "365", label: "1 year" }, { value: "custom", label: "Custom" }]} />
        </Field>
        {dur === "custom" && <Input type="number" mono value={customDur} onChange={(e) => setCustomDur(e.target.value)} suffix="days" className="w-40" />}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Start date">
            <Input type="date" value={start} min={toInputDate(Date.now())} onChange={(e) => setStart(e.target.value)} />
          </Field>
          <Field label="Expiration date">
            <div className="h-9 rounded-[11px] border border-line bg-surface-2 px-3 flex items-center text-[13.5px] mono">{dateFmt(end)}</div>
          </Field>
        </div>
        <div className="rounded-[14px] border border-line p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-[0.07em] text-faint mb-2">Restrictions while active</div>
          <ul className="space-y-1.5 text-[12.5px] text-fg-2">
            {[
              `${rec?.name ?? "This destination"} must receive exactly ${pctOk ? p : "—"}% of revenue entering ${vault.name}.`,
              "The allocation cannot be lowered, removed or redirected until expiry.",
              "Other outputs remain editable as long as the total equals 100%.",
              "The commitment cannot be cancelled once locked.",
              "It is shown on your public transparency page.",
            ].map((t) => (
              <li key={t} className="flex gap-2">
                <Check className="size-3.5 text-orange mt-0.5 shrink-0" /> {t}
              </li>
            ))}
          </ul>
        </div>
        <div className="flex gap-2 rounded-[12px] bg-info-soft border border-info/15 p-3 text-[12px] text-fg-2">
          <Info className="size-3.5 text-info mt-0.5 shrink-0" />
          Commitments only apply to revenue received by the configured vault ({vault.name}). Funds sent to other wallets or vaults are not covered.
        </div>
        <label className="flex items-start gap-2.5 cursor-pointer select-none">
          <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-0.5 size-4 accent-[#ff571a]" />
          <span className="text-[12.5px] text-fg-2">I understand this allocation will be locked until {dateFmt(end)} and cannot be changed or cancelled (simulated).</span>
        </label>
      </div>
    </Modal>
  );
}

export default function CommitmentsPage() {
  const { data } = useProject();
  const cancel = useApp((s) => s.cancelCommitment);
  const [open, setOpen] = useState(false);
  const split = mainSplit(data);
  const vault = mainVault(data);
  const now = Date.now();

  const rows = useMemo(
    () =>
      data.commitments
        .map((c) => ({ c, r: commitmentRemaining(c, now), rec: data.recipients.find((x) => x.id === c.recipientId) }))
        .sort((a, b) => a.r.end - b.r.end),
    [data.commitments, data.recipients, now],
  );

  return (
    <div>
      <PageHeader
        title="Revenue commitments"
        subtitle="Publicly commit to allocation rules so holders can verify how revenue is used."
        actions={
          <Button variant="primary" onClick={() => setOpen(true)}>
            <Plus className="size-4" /> New commitment
          </Button>
        }
      />
      <div className="flex gap-3 rounded-[16px] border border-info/15 bg-info-soft px-4 py-3 mb-4 text-[13px] text-fg-2">
        <ShieldCheck className="size-4 text-info mt-0.5 shrink-0" />
        <span>
          Commitments apply only to revenue received by <strong>{vault.name}</strong>. While active, the committed allocation is locked in Flow Studio and any publish that changes it is rejected.
        </span>
      </div>

      {rows.length === 0 ? (
        <Card>
          <Empty icon={<Lock />} title="No commitments yet" body="Lock an allocation to show holders that revenue will be used as promised." action={<Button variant="primary" onClick={() => setOpen(true)}><Plus className="size-4" /> New commitment</Button>} />
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {rows.map(({ c, r, rec }) => {
            const elapsed = Math.min(1, Math.max(0, (now - c.startDate) / (c.durationDays * DAY)));
            const state: Commitment["status"] | "expired" = r.end <= now ? "expired" : r.upcoming ? "scheduled" : "locked";
            return (
              <div key={c.id} className="card p-5 relative overflow-hidden">
                {state === "locked" && <div className="absolute -top-16 -right-16 size-48 rounded-full pointer-events-none" style={{ background: "radial-gradient(closest-side, rgba(255,122,26,0.12), transparent)" }} />}
                <div className="relative flex items-start gap-4">
                  <div className="relative">
                    <Ring pct={1 - elapsed} />
                    <div className="absolute inset-0 flex flex-col items-center justify-center">
                      <span className="mono text-[15px] font-semibold leading-none">{r.remainingDays}</span>
                      <span className="text-[9.5px] text-muted mt-0.5">days</span>
                    </div>
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[15px] font-semibold tracking-[-0.02em] truncate">{c.label}</span>
                      <Badge tone={state === "locked" ? "orange" : state === "scheduled" ? "info" : "neutral"}>
                        {state === "locked" ? <Lock className="size-3" /> : state === "scheduled" ? <CalendarClock className="size-3" /> : <LockOpen className="size-3" />}
                        {state === "locked" ? "Locked" : state === "scheduled" ? "Scheduled" : "Expired"}
                      </Badge>
                    </div>
                    <div className="text-[12.5px] text-muted mt-0.5">{rec?.name ?? "Unknown recipient"}</div>
                    <div className="mt-3 grid grid-cols-3 gap-3 text-[12px]">
                      <div>
                        <div className="text-muted">Allocation</div>
                        <div className="mono text-[16px] font-semibold mt-0.5">{c.pct}%</div>
                      </div>
                      <div>
                        <div className="text-muted">Commitment period</div>
                        <div className="text-[13px] font-medium mt-0.5">{c.durationDays} days</div>
                      </div>
                      <div>
                        <div className="text-muted">Remaining</div>
                        <div className="text-[13px] font-medium mt-0.5">{r.remainingDays} days</div>
                      </div>
                    </div>
                  </div>
                </div>
                <div className="relative mt-4 pt-3 border-t border-line flex items-center justify-between text-[12px] text-muted">
                  <span>
                    {dateFmt(c.startDate)} → {dateFmt(r.end)}
                  </span>
                  {state === "scheduled" ? (
                    <button onClick={() => { cancel(c.id); toast.success("Scheduled commitment cancelled"); }} className="text-neg font-medium hover:underline">
                      Cancel
                    </button>
                  ) : (
                    <span>Configuration: <span className="text-fg font-medium">{state === "locked" ? "Locked" : "Unlocked"}</span></span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Card className="mt-4 overflow-hidden">
        <CardHeader
          title="Configuration status"
          subtitle="Main Revenue Flow outputs and whether they can be edited"
          action={
            <Link href="/flow-studio">
              <Button size="sm"><Workflow className="size-3.5" /> Open Flow Studio</Button>
            </Link>
          }
          className="pb-3"
        />
        <div className="divide-y divide-line border-t border-line">
          {(split?.data.outputs ?? []).map((o) => {
            const c = data.commitments.find((x) => x.recipientId === o.recipientId && commitmentRemaining(x, now).active);
            return (
              <div key={o.id} className="flex items-center gap-4 px-5 py-3 text-[13px]">
                <span className={cn("size-8 rounded-[10px] flex items-center justify-center", c ? "bg-orange-soft text-orange" : "bg-sunken text-muted")}>{c ? <Lock className="size-3.5" /> : <LockOpen className="size-3.5" />}</span>
                <span className="flex-1 font-medium">{o.label}</span>
                <span className="mono w-14 text-right">{fmt(o.pct, 0)}%</span>
                <span className="w-56 text-right">
                  {c ? <Badge tone="orange">Locked until {dateFmt(commitmentRemaining(c, now).end)}</Badge> : <Badge>Editable</Badge>}
                </span>
              </div>
            );
          })}
        </div>
      </Card>
      <CommitmentModal open={open} onClose={() => setOpen(false)} />
    </div>
  );
}
