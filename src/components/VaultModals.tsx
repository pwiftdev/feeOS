"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowDownLeft, ArrowUpRight, CircleCheck, LoaderCircle, Vault as VaultIcon, ShieldCheck, Info } from "lucide-react";
import type { Transaction, Vault } from "@/lib/types";
import { Button, Field, Input, Modal, Select, Segmented, CopyButton } from "./ui";
import { useApp, useProject } from "@/store/useApp";
import { fmt, short, toUsd, usd } from "@/lib/format";
import { isValidAddress } from "@/lib/random";
import { toast } from "@/store/useToast";

type Stage = "form" | "signing" | "processing" | "done";

export function TxProgress({ stage, tx, verb }: { stage: Stage; tx: Transaction | null; verb: string }) {
  return (
    <div className="py-6 text-center">
      <div className="mx-auto size-16 relative flex items-center justify-center">
        <AnimatePresence mode="wait">
          {stage === "done" ? (
            <motion.div key="ok" initial={{ scale: 0, rotate: -40 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: "spring", stiffness: 380, damping: 15 }} className="size-16 rounded-full bg-pos text-white flex items-center justify-center">
              <CircleCheck className="size-8" />
              <motion.span className="absolute inset-0 rounded-full border-2 border-pos" initial={{ scale: 1, opacity: 0.7 }} animate={{ scale: 1.7, opacity: 0 }} transition={{ duration: 0.8 }} />
            </motion.div>
          ) : (
            <motion.div key="spin" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="size-16 rounded-full glass-orange flex items-center justify-center">
              <LoaderCircle className="size-7 text-white animate-spin relative z-[1]" />
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <div className="mt-4 text-[16px] font-semibold tracking-[-0.02em]">
        {stage === "signing" ? "Approve in your wallet" : stage === "processing" ? `${verb}…` : `${verb} confirmed`}
      </div>
      <div className="text-[12.5px] text-muted mt-1">
        {stage === "signing" ? "Simulated approval — no real signature is requested." : stage === "processing" ? "Waiting for simulated confirmation" : "Balances updated across feeOS."}
      </div>
      {stage === "done" && tx && (
        <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 }} className="mt-5 mx-auto max-w-[300px] rounded-[12px] border border-line bg-surface-2 px-3 py-2.5 text-[12.5px] flex items-center justify-between">
          <span className="text-muted">Signature</span>
          <span className="mono flex items-center gap-1">
            {short(tx.signature, 6, 6)} <CopyButton text={tx.signature} label="Signature copied" />
          </span>
        </motion.div>
      )}
    </div>
  );
}

function useStaged() {
  const [stage, setStage] = useState<Stage>("form");
  const run = (fn: () => void) => {
    setStage("signing");
    setTimeout(() => setStage("processing"), 900);
    setTimeout(() => {
      fn();
      setStage("done");
    }, 1900);
  };
  return { stage, setStage, run };
}

export function DepositModal({ open, onClose, vaultId }: { open: boolean; onClose: () => void; vaultId?: string }) {
  const { data } = useProject();
  const deposit = useApp((s) => s.deposit);
  const [vid, setVid] = useState(vaultId ?? data.vaults[0]?.id);
  const [amount, setAmount] = useState("");
  const [source, setSource] = useState("Connected wallet");
  const [tx, setTx] = useState<Transaction | null>(null);
  const { stage, setStage, run } = useStaged();
  useEffect(() => {
    if (open) {
      setVid(vaultId ?? data.vaults[0]?.id);
      setAmount("");
      setStage("form");
      setTx(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, vaultId]);
  const v = data.vaults.find((x) => x.id === vid);
  const n = parseFloat(amount);
  const walletBal = v?.token === "USDC" ? 2450 : 42.18;
  const valid = Number.isFinite(n) && n > 0 && n <= walletBal;
  return (
    <Modal
      open={open}
      onClose={() => stage !== "signing" && stage !== "processing" && onClose()}
      width={460}
      title={stage === "form" ? "Deposit to vault" : undefined}
      subtitle={stage === "form" ? "Simulated deposit — no funds leave your wallet." : undefined}
      icon={stage === "form" ? <span className="size-10 rounded-[12px] bg-pos-soft text-pos flex items-center justify-center"><ArrowDownLeft className="size-5" /></span> : undefined}
      footer={
        stage === "form" ? (
          <>
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
            <Button
              variant="primary"
              disabled={!valid || !v}
              onClick={() =>
                run(() => {
                  const t = deposit(v!.id, n, source);
                  setTx(t);
                  toast.success("Deposit confirmed", `${fmt(n)} ${v!.token} added to ${v!.name}.`);
                })
              }
            >
              Deposit {valid ? `${fmt(n)} ${v?.token}` : ""}
            </Button>
          </>
        ) : stage === "done" ? (
          <Button variant="dark" onClick={onClose}>Done</Button>
        ) : undefined
      }
    >
      {stage === "form" ? (
        <div className="space-y-4">
          <Field label="Vault">
            <Select value={vid} onChange={(e) => setVid(e.target.value)}>
              {data.vaults.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name} · {fmt(x.balance)} {x.token}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Amount" hint={`Wallet balance: ${fmt(walletBal)} ${v?.token ?? "SOL"} (simulated)`} error={amount && !valid ? (n > walletBal ? "Exceeds wallet balance" : "Enter a positive amount") : null}>
            <Input autoFocus type="number" mono value={amount} onChange={(e) => setAmount(e.target.value)} suffix={v?.token} invalid={!!amount && !valid} />
          </Field>
          <div className="flex gap-1.5 -mt-2">
            {[1, 5, 10, 25].map((x) => (
              <button key={x} onClick={() => setAmount(String(x))} className="press h-7 px-2.5 rounded-[8px] border border-line text-[12px] mono text-fg-2 hover:bg-hover">
                {x}
              </button>
            ))}
          </div>
          <Field label="Source">
            <Segmented layoutId="dep-src" value={source} onChange={setSource} options={[{ value: "Connected wallet", label: "Connected wallet" }, { value: "Creator fee claim", label: "Claim creator fees" }]} />
          </Field>
          {v?.role === "revenue" && (
            <div className="flex gap-2 rounded-[12px] bg-info-soft border border-info/15 p-3 text-[12px] text-fg-2">
              <Info className="size-3.5 text-info mt-0.5 shrink-0" />
              Deposits to the main revenue vault count as creator revenue and are distributed by its linked workflow.
            </div>
          )}
        </div>
      ) : (
        <TxProgress stage={stage} tx={tx} verb="Deposit" />
      )}
    </Modal>
  );
}

export function WithdrawModal({ open, onClose, vaultId }: { open: boolean; onClose: () => void; vaultId?: string }) {
  const { data } = useProject();
  const wallet = useApp((s) => s.wallet);
  const withdraw = useApp((s) => s.withdraw);
  const [vid, setVid] = useState(vaultId ?? data.vaults[0]?.id);
  const [amount, setAmount] = useState("");
  const [dest, setDest] = useState(wallet.address ?? "");
  const [tx, setTx] = useState<Transaction | null>(null);
  const { stage, setStage, run } = useStaged();
  useEffect(() => {
    if (open) {
      setVid(vaultId ?? data.vaults[0]?.id);
      setAmount("");
      setDest(wallet.address ?? "");
      setStage("form");
      setTx(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, vaultId]);
  const v = data.vaults.find((x) => x.id === vid);
  const available = v ? Math.max(0, v.balance - v.reserved - v.pending) : 0;
  const n = parseFloat(amount);
  const destOk = isValidAddress(dest);
  const valid = Number.isFinite(n) && n > 0 && n <= available + 1e-9 && destOk;
  const locked = v?.role === "revenue" && data.commitments.length > 0;
  return (
    <Modal
      open={open}
      onClose={() => stage !== "signing" && stage !== "processing" && onClose()}
      width={460}
      title={stage === "form" ? "Withdraw from vault" : undefined}
      subtitle={stage === "form" ? "Only the available balance can be withdrawn." : undefined}
      icon={stage === "form" ? <span className="size-10 rounded-[12px] bg-sunken text-fg-2 flex items-center justify-center"><ArrowUpRight className="size-5" /></span> : undefined}
      footer={
        stage === "form" ? (
          <>
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
            <Button
              variant="primary"
              disabled={!valid}
              onClick={() =>
                run(() => {
                  const t = withdraw(v!.id, n, dest);
                  setTx(t);
                  toast.success("Withdrawal confirmed", `${fmt(n)} ${v!.token} sent to ${short(dest)}.`);
                })
              }
            >
              Withdraw {valid ? `${fmt(n)} ${v?.token}` : ""}
            </Button>
          </>
        ) : stage === "done" ? (
          <Button variant="dark" onClick={onClose}>Done</Button>
        ) : undefined
      }
    >
      {stage === "form" ? (
        <div className="space-y-4">
          <Field label="Vault">
            <Select value={vid} onChange={(e) => setVid(e.target.value)}>
              {data.vaults.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name} · {fmt(x.balance)} {x.token}
                </option>
              ))}
            </Select>
          </Field>
          {v && (
            <div className="grid grid-cols-3 gap-2 text-center">
              {[
                ["Available", available],
                ["Reserved", v.reserved],
                ["Pending", v.pending],
              ].map(([k, val]) => (
                <div key={k as string} className="rounded-[12px] bg-surface-2 border border-line py-2">
                  <div className="text-[11.5px] text-muted">{k}</div>
                  <div className="mono text-[13.5px] font-medium mt-0.5">{fmt(val as number)}</div>
                </div>
              ))}
            </div>
          )}
          <Field label="Amount" error={amount && Number.isFinite(n) && n > available ? `Only ${fmt(available)} ${v?.token} is available` : null}>
            <Input autoFocus type="number" mono value={amount} onChange={(e) => setAmount(e.target.value)} suffix={<button onClick={() => setAmount(String(+available.toFixed(4)))} className="text-orange font-medium text-[12px]">Max</button>} />
          </Field>
          <Field label="Destination address" error={dest && !destOk ? "Not a valid Solana address" : null} hint="Defaults to your connected wallet">
            <Input mono value={dest} onChange={(e) => setDest(e.target.value.trim())} invalid={!!dest && !destOk} />
          </Field>
          {locked && (
            <div className="flex gap-2 rounded-[12px] bg-orange-soft border border-orange/20 p-3 text-[12px] text-fg-2">
              <ShieldCheck className="size-3.5 text-orange mt-0.5 shrink-0" />
              Active commitments are recorded publicly. Withdrawals from this vault are shown on your transparency page.
            </div>
          )}
        </div>
      ) : (
        <TxProgress stage={stage} tx={tx} verb="Withdrawal" />
      )}
    </Modal>
  );
}

export function NewVaultModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data } = useProject();
  const addVault = useApp((s) => s.addVault);
  const [name, setName] = useState("");
  const [token, setToken] = useState<Vault["token"]>("SOL");
  const [ownerKind, setOwnerKind] = useState<Vault["ownerKind"]>("wallet");
  const [wf, setWf] = useState("");
  useEffect(() => {
    if (open) {
      setName("");
      setToken("SOL");
      setOwnerKind("wallet");
      setWf("");
    }
  }, [open]);
  return (
    <Modal
      open={open}
      onClose={onClose}
      width={460}
      title="Create vault"
      subtitle="A program-derived vault that only your workflows can move funds from."
      icon={<span className="glass-orange size-10 rounded-[12px] flex items-center justify-center text-white"><VaultIcon className="size-4 relative z-[1]" /></span>}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!name.trim()}
            onClick={() => {
              const v = addVault({ name: name.trim(), token, owner: ownerKind === "wallet" ? "Creator wallet" : "Squads multisig", ownerKind, workflowId: wf || undefined });
              toast.success("Vault created", `${v.name} · ${short(v.address)}`);
              onClose();
            }}
          >
            Create vault
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Vault name">
          <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Marketing Vault" maxLength={32} />
        </Field>
        <Field label="Token">
          <Segmented layoutId="nv-tok" value={token} onChange={setToken} options={[{ value: "SOL", label: "SOL" }, { value: "USDC", label: "USDC" }]} />
        </Field>
        <Field label="Owner">
          <Segmented layoutId="nv-own" value={ownerKind} onChange={setOwnerKind} options={[{ value: "wallet", label: "Connected wallet" }, { value: "multisig", label: "Squads multisig" }]} />
        </Field>
        <Field label="Linked workflow" hint="Optional. Linked workflows distribute this vault's deposits automatically.">
          <Select value={wf} onChange={(e) => setWf(e.target.value)}>
            <option value="">None</option>
            {data.workflows.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </Select>
        </Field>
      </div>
    </Modal>
  );
}

export const vaultUsd = (v: Vault) => toUsd(v.balance, v.token);
export { usd };
