"use client";

import { useEffect, useState } from "react";
import { Sun, Moon, RotateCcw, LogOut, Sparkles, Globe } from "lucide-react";
import Link from "next/link";
import { Button, Card, Field, Input, Modal, PageHeader, Segmented, Switch, Badge } from "@/components/ui";
import { useApp, useProject } from "@/store/useApp";
import { toast } from "@/store/useToast";
import { projectWebsite, projectSocialLink } from "@/lib/project-links";
import { short } from "@/lib/format";

function Row({ title, desc, children }: { title: string; desc?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 border-b border-line last:border-0">
      <div className="min-w-0 max-w-md">
        <div className="text-[13.5px] font-medium">{title}</div>
        {desc && <div className="text-[12.5px] text-muted mt-0.5">{desc}</div>}
      </div>
      {children}
    </div>
  );
}

export default function SettingsPage() {
  const { project } = useProject();
  const s = useApp();
  const [form, setForm] = useState({ name: project.name, website: project.website, x: project.x });
  const [reset, setReset] = useState(false);
  useEffect(() => setForm({ name: project.name, website: project.website, x: project.x }), [project]);
  const changed = form.name !== project.name || form.website !== project.website || form.x !== project.x;
  const website = projectWebsite(form.website);
  const urlOk = !form.website || !!website;
  const handleOk = !form.x || !!projectSocialLink(form.x);

  return (
    <div className="max-w-[860px]">
      <PageHeader title="Settings" subtitle="Project profile, appearance and demo environment." />

      <h2 className="text-[12px] font-semibold uppercase tracking-[0.08em] text-faint mb-2.5">Project</h2>
      <Card className="mb-6">
        <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Project name">
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={28} />
          </Field>
          <Field label="Ticker" hint="Set by the token mint">
            <Input value={`$${project.ticker}`} disabled mono />
          </Field>
          <Field label="Website" error={urlOk ? null : "Use a full HTTPS URL, e.g. https://example.com"}>
            <Input value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value.trim() })} placeholder="https://" invalid={!urlOk} />
          </Field>
          <Field label="X handle" error={handleOk ? null : "Use 1–15 letters, digits or underscores."}>
            <Input value={form.x} onChange={(e) => setForm({ ...form, x: e.target.value.replace(/^@/, "").trim() })} prefix="@" invalid={!handleOk} />
          </Field>
        </div>
        <Row title="Public transparency page" desc="Availability in this browser’s demo workspace.">
          <div className="flex items-center gap-3">
            {project.isPublic && <Link href={`/project/${project.slug}`} className="text-[12.5px] text-orange font-medium flex items-center gap-1"><Globe className="size-3.5" /> Preview</Link>}
            <Switch checked={project.isPublic} onChange={(v) => { s.updateProject({ isPublic: v }); toast.info(v ? "Public page enabled" : "Public page disabled"); }} label="Public page" />
          </div>
        </Row>
        <div className="px-5 py-3 border-t border-line bg-surface-2 flex justify-end gap-2 rounded-b-[18px]">
          <Button variant="ghost" disabled={!changed} onClick={() => setForm({ name: project.name, website: project.website, x: project.x })}>Discard</Button>
          <Button variant="primary" disabled={!changed || !form.name.trim() || !urlOk || !handleOk} onClick={() => { s.updateProject({ name: form.name.trim(), website: website?.href ?? "", x: form.x }); toast.success("Project updated"); }}>Save changes</Button>
        </div>
      </Card>

      <h2 className="text-[12px] font-semibold uppercase tracking-[0.08em] text-faint mb-2.5">Appearance</h2>
      <Card className="mb-6">
        <Row title="Theme" desc="Light is optimised for financial readability; dark for low-light work.">
          <Segmented layoutId="theme" value={s.theme} onChange={s.setTheme} options={[{ value: "light", label: <span className="flex items-center gap-1.5"><Sun className="size-3.5" /> Light</span> }, { value: "dark", label: <span className="flex items-center gap-1.5"><Moon className="size-3.5" /> Dark</span> }]} />
        </Row>
        <Row title="Default denomination" desc="Used for charts and headline figures.">
          <Segmented layoutId="den" value={s.denomination} onChange={s.setDenomination} options={[{ value: "SOL", label: "SOL" }, { value: "USD", label: "USD" }]} />
        </Row>
        <Row title="Reduce motion" desc="Disables flow particles and shortens animations. feeOS also follows your system setting.">
          <Switch checked={s.reduceMotion} onChange={s.setReduceMotion} label="Reduce motion" />
        </Row>
      </Card>

      <h2 className="text-[12px] font-semibold uppercase tracking-[0.08em] text-faint mb-2.5">Wallet & network</h2>
      <Card className="mb-6">
        <Row title="Connected wallet" desc={s.wallet.connected ? `${s.wallet.provider === "Demo" ? "Demo wallet" : s.wallet.provider} · ${short(s.wallet.address ?? "", 6, 6)}` : "Not connected"}>
          {s.wallet.connected ? (
            <Button size="sm" variant="danger" onClick={() => { s.disconnectWallet(); toast.info("Wallet disconnected"); }}><LogOut className="size-3.5" /> Disconnect</Button>
          ) : (
            <Button size="sm" variant="primary" onClick={() => window.dispatchEvent(new CustomEvent("feeos:connect"))}>Connect wallet</Button>
          )}
        </Row>
        <Row title="Network" desc="The prototype runs against a simulated ledger. Mainnet and devnet are not available yet.">
          <Badge tone="orange" dot>Demo network</Badge>
        </Row>
        <Row title="Security" desc="feeOS never asks for private keys or seed phrases. All signatures in this demo are simulated.">
          <Badge tone="pos">Simulation only</Badge>
        </Row>
      </Card>

      <h2 className="text-[12px] font-semibold uppercase tracking-[0.08em] text-faint mb-2.5">Demo environment</h2>
      <Card>
        <Row title="Replay onboarding" desc="Walk through wallet connection and the three-step setup again.">
          <Button size="sm" onClick={() => { s.disconnectWallet(); setTimeout(() => window.dispatchEvent(new CustomEvent("feeos:connect")), 50); useApp.setState({ onboarded: false }); }}><Sparkles className="size-3.5" /> Replay</Button>
        </Row>
        <Row title="Reset demo data" desc="Restore all projects, vaults, workflows and transactions to their initial state.">
          <Button size="sm" variant="danger" onClick={() => setReset(true)}><RotateCcw className="size-3.5" /> Reset</Button>
        </Row>
      </Card>

      <Modal
        open={reset}
        onClose={() => setReset(false)}
        width={420}
        title="Reset demo data?"
        subtitle="Workflows, vault balances, recipients and history will return to their initial state. Your theme and wallet connection are kept."
        footer={
          <>
            <Button variant="ghost" onClick={() => setReset(false)}>Cancel</Button>
            <Button variant="dark" onClick={() => { s.resetDemo(); setReset(false); toast.success("Demo data reset"); }}>Reset data</Button>
          </>
        }
      >
        <span />
      </Modal>
    </div>
  );
}
