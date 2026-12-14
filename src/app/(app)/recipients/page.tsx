"use client";

import { useEffect, useMemo, useState } from "react";
import { BadgeCheck, Plus, Pencil, Trash, UserRound, LoaderCircle, Search, Lock } from "lucide-react";
import { Badge, Button, Card, CopyButton, Empty, Field, Input, Modal, PageHeader, Segmented, Select, Tooltip } from "@/components/ui";
import { CATEGORY_ICON } from "@/components/derive";
import { useApp, useProject, commitmentRemaining } from "@/store/useApp";
import type { Recipient, RecipientCategory } from "@/lib/types";
import { isValidAddress } from "@/lib/random";
import { cn, fmt, short, timeAgo } from "@/lib/format";
import { toast } from "@/store/useToast";

const CATS: RecipientCategory[] = ["development", "treasury", "liquidity", "community", "marketing", "custom"];
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

function RecipientModal({ open, onClose, editing }: { open: boolean; onClose: () => void; editing: Recipient | null }) {
  const add = useApp((s) => s.addRecipient);
  const update = useApp((s) => s.updateRecipient);
  const { data } = useProject();
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [category, setCategory] = useState<RecipientCategory>("development");
  const [kind, setKind] = useState<Recipient["kind"]>("wallet");
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    if (open) {
      setName(editing?.name ?? "");
      setAddress(editing?.address ?? "");
      setCategory(editing?.category ?? "development");
      setKind(editing?.kind ?? "wallet");
      setTouched(false);
    }
  }, [open, editing]);
  const dup = data.recipients.some((r) => r.address === address.trim() && r.id !== editing?.id);
  const addrErr = !address ? "Address is required" : !isValidAddress(address) ? "Not a valid Solana address (base58, 32–44 characters)" : dup ? "This address is already a recipient" : null;
  const valid = name.trim() && !addrErr;
  return (
    <Modal
      open={open}
      onClose={onClose}
      width={480}
      title={editing ? "Edit recipient" : "Add recipient"}
      subtitle="Recipients can be used as destinations in any workflow."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!valid}
            onClick={() => {
              if (editing) {
                update(editing.id, { name: name.trim(), address: address.trim(), category, kind, verified: editing.address === address.trim() ? editing.verified : false });
                toast.success("Recipient updated", name.trim());
              } else {
                add({ name: name.trim(), address: address.trim(), category, kind });
                toast.success("Recipient added", `${name.trim()} · ${short(address.trim())}`);
              }
              onClose();
            }}
          >
            {editing ? "Save changes" : "Add recipient"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Name">
          <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Design contractor" maxLength={36} />
        </Field>
        <Field label="Wallet address" error={touched ? addrErr : null}>
          <Input mono value={address} onChange={(e) => setAddress(e.target.value.trim())} onBlur={() => setTouched(true)} placeholder="Base58 Solana address" invalid={touched && !!addrErr} />
        </Field>
        <Field label="Category">
          <Select value={category} onChange={(e) => setCategory(e.target.value as RecipientCategory)}>
            {CATS.map((c) => (
              <option key={c} value={c}>{cap(c)}</option>
            ))}
          </Select>
        </Field>
        <Field label="Account type">
          <Segmented layoutId="rk" value={kind} onChange={setKind} options={[{ value: "wallet", label: "Wallet" }, { value: "multisig", label: "Multisig" }, { value: "vault", label: "Vault" }, { value: "protocol", label: "Protocol" }]} />
        </Field>
      </div>
    </Modal>
  );
}

export default function RecipientsPage() {
  const { data } = useProject();
  const update = useApp((s) => s.updateRecipient);
  const remove = useApp((s) => s.removeRecipient);
  const [modal, setModal] = useState<{ open: boolean; editing: Recipient | null }>({ open: false, editing: null });
  const [verifying, setVerifying] = useState<string | null>(null);
  const [del, setDel] = useState<Recipient | null>(null);
  const [q, setQ] = useState("");
  const total = data.recipients.reduce((a, r) => a + r.totalReceived, 0) || 1;

  const usage = useMemo(() => {
    const m: Record<string, string[]> = {};
    data.workflows.forEach((w) =>
      w.nodes.forEach((n) => {
        const ids = [n.data.recipientId, ...(n.data.outputs ?? []).map((o) => o.recipientId)].filter(Boolean) as string[];
        ids.forEach((id) => {
          m[id] ??= [];
          if (!m[id].includes(w.name)) m[id].push(w.name);
        });
      }),
    );
    return m;
  }, [data.workflows]);

  const rows = data.recipients.filter((r) => (r.name + r.address + r.category).toLowerCase().includes(q.toLowerCase()));

  return (
    <div>
      <PageHeader
        title="Recipients"
        subtitle="Wallets, multisigs and protocols that receive your revenue."
        actions={
          <Button variant="primary" onClick={() => setModal({ open: true, editing: null })}>
            <Plus className="size-4" /> Add recipient
          </Button>
        }
      />
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <div className="text-[13px] text-muted">
            {data.recipients.length} recipients · {data.recipients.filter((r) => r.verified).length} verified
          </div>
          <Input prefix={<Search className="size-4" />} placeholder="Search recipients" value={q} onChange={(e) => setQ(e.target.value)} className="w-full sm:w-[280px]" />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-[13px] min-w-[860px]">
            <thead>
              <tr className="border-y border-line bg-surface-2 text-[11.5px] uppercase tracking-[0.05em] text-faint">
                <th className="text-left font-medium py-2.5 pl-5">Recipient</th>
                <th className="text-left font-medium">Address</th>
                <th className="text-left font-medium">Used in</th>
                <th className="text-right font-medium">Received</th>
                <th className="text-left font-medium pl-6">Share</th>
                <th className="text-left font-medium">Status</th>
                <th className="pr-5" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const share = (r.totalReceived / total) * 100;
                const locked = data.commitments.some((c) => c.recipientId === r.id && commitmentRemaining(c).active);
                return (
                  <tr key={r.id} className="border-b border-line last:border-0 hover:bg-hover/60 transition-colors">
                    <td className="py-3 pl-5">
                      <div className="flex items-center gap-3">
                        <span className="icon-glass size-9 rounded-[11px] flex items-center justify-center text-fg-2 [&>svg]:size-4">{CATEGORY_ICON[r.category]}</span>
                        <div>
                          <div className="font-medium flex items-center gap-1.5">
                            {r.name}
                            {locked && (
                              <Tooltip content="Protected by an active commitment">
                                <Lock className="size-3 text-orange" />
                              </Tooltip>
                            )}
                          </div>
                          <div className="text-[12px] text-muted">
                            {cap(r.category)} · {cap(r.kind)}
                            {r.note ? ` · ${r.note}` : ""}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <span className="mono text-fg-2 flex items-center gap-1">
                        {short(r.address, 5, 5)} <CopyButton text={r.address} label="Address copied" />
                      </span>
                    </td>
                    <td className="text-fg-2">{usage[r.id]?.length ? <span className="truncate block max-w-[180px]">{usage[r.id].join(", ")}</span> : <span className="text-faint">Not used</span>}</td>
                    <td className="text-right mono">{fmt(r.totalReceived)} SOL</td>
                    <td className="pl-6">
                      <div className="flex items-center gap-2">
                        <span className="w-20 h-1.5 rounded-full bg-sunken overflow-hidden">
                          <span className="block h-full bg-orange rounded-full" style={{ width: `${share}%` }} />
                        </span>
                        <span className="mono text-[12px] text-muted w-10">{fmt(share, 0)}%</span>
                      </div>
                    </td>
                    <td>
                      {r.verified ? (
                        <Badge tone="pos">
                          <BadgeCheck className="size-3" /> Verified
                        </Badge>
                      ) : (
                        <button
                          onClick={() => {
                            setVerifying(r.id);
                            setTimeout(() => {
                              update(r.id, { verified: true });
                              setVerifying(null);
                              toast.success("Recipient verified", `${r.name} proved ownership (simulated message signature).`);
                            }, 1400);
                          }}
                          className="press inline-flex items-center gap-1.5 h-[22px] px-2 rounded-full border border-dashed border-warn/40 text-warn text-[11.5px] font-medium hover:bg-warn-soft"
                        >
                          {verifying === r.id ? <LoaderCircle className="size-3 animate-spin" /> : null}
                          {verifying === r.id ? "Verifying…" : "Unverified · Verify"}
                        </button>
                      )}
                    </td>
                    <td className="pr-5">
                      <div className="flex items-center justify-end gap-0.5">
                        <Tooltip content="Edit">
                          <button onClick={() => setModal({ open: true, editing: r })} className="press p-1.5 rounded-lg text-muted hover:text-fg hover:bg-hover" aria-label={`Edit ${r.name}`}>
                            <Pencil className="size-3.5" />
                          </button>
                        </Tooltip>
                        <Tooltip content={usage[r.id]?.length ? "In use by a workflow" : "Remove"}>
                          <button
                            disabled={!!usage[r.id]?.length}
                            onClick={() => setDel(r)}
                            className={cn("press p-1.5 rounded-lg text-muted hover:text-neg hover:bg-neg-soft disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-muted")}
                            aria-label={`Remove ${r.name}`}
                          >
                            <Trash className="size-3.5" />
                          </button>
                        </Tooltip>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {rows.length === 0 && <Empty icon={<UserRound />} title="No recipients found" body="Add a wallet, multisig or protocol to start routing revenue." />}
        </div>
      </Card>
      <p className="text-[12px] text-faint mt-3">Added {timeAgo(Math.min(...data.recipients.map((r) => r.createdAt)))} · Verification uses a simulated message signature; no keys are requested.</p>

      <RecipientModal open={modal.open} editing={modal.editing} onClose={() => setModal({ open: false, editing: null })} />
      <Modal
        open={!!del}
        onClose={() => setDel(null)}
        width={420}
        title={`Remove ${del?.name}?`}
        subtitle="The recipient will be removed from this project. Past transactions are kept."
        footer={
          <>
            <Button variant="ghost" onClick={() => setDel(null)}>Cancel</Button>
            <Button
              variant="dark"
              onClick={() => {
                if (del) {
                  remove(del.id);
                  toast.success("Recipient removed", del.name);
                }
                setDel(null);
              }}
            >
              Remove recipient
            </Button>
          </>
        }
      >
        <span />
      </Modal>
    </div>
  );
}
