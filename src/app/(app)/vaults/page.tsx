"use client";

import { useState } from "react";
import Link from "next/link";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip as RTooltip, XAxis, YAxis, ReferenceLine } from "recharts";
import { ArrowDownLeft, ArrowUpRight, Plus, Vault as VaultIcon, Code, Layers, Droplets, Workflow, Users, Wallet } from "lucide-react";
import { AnimatedNumber, Badge, Button, Card, CardHeader, CopyButton, LogoMark, PageHeader } from "@/components/ui";
import { DepositModal, NewVaultModal, WithdrawModal, vaultUsd } from "@/components/VaultModals";
import { TxTable } from "@/components/tx";
import { useProject } from "@/store/useApp";
import { vaultFlows } from "@/lib/mock";
import { fmt, short, usd, cn } from "@/lib/format";
import type { Vault } from "@/lib/types";

const ROLE_ICON: Record<Vault["role"], React.ReactNode> = {
  revenue: <VaultIcon />,
  development: <Code />,
  community: <Layers />,
  liquidity: <Droplets />,
  custom: <Wallet />,
};

function VaultCard({ v, onDeposit, onWithdraw }: { v: Vault; onDeposit: () => void; onWithdraw: () => void }) {
  const { data } = useProject();
  const wf = data.workflows.find((w) => w.id === v.workflowId);
  const available = Math.max(0, v.balance - v.reserved - v.pending);
  const total = Math.max(v.balance, 0.0001);
  const isMain = v.role === "revenue";
  return (
    <div id={v.id} className={cn("card p-5 relative overflow-hidden scroll-mt-24", isMain && "border-orange/25")}>
      {isMain && <div className="absolute -top-20 -right-16 size-64 rounded-full pointer-events-none" style={{ background: "radial-gradient(closest-side, rgba(255,122,26,0.14), transparent)" }} />}
      <div className="relative flex items-start justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          {isMain ? <LogoMark size={40} /> : <span className="icon-glass size-10 rounded-[12px] flex items-center justify-center text-fg-2 [&>svg]:size-[18px]">{ROLE_ICON[v.role]}</span>}
          <div className="min-w-0">
            <div className="text-[15px] font-semibold tracking-[-0.02em] truncate">{v.name}</div>
            <div className="flex items-center gap-1 mono text-[12px] text-muted">
              {short(v.address, 5, 5)} <CopyButton text={v.address} label="Vault address copied" />
            </div>
          </div>
        </div>
        <Badge tone={v.automation === "active" ? "pos" : v.automation === "paused" ? "warn" : "neutral"} dot>
          {v.automation === "active" ? "Automated" : v.automation === "paused" ? "Paused" : "Manual"}
        </Badge>
      </div>
      <div className="relative mt-5 flex items-baseline gap-2">
        <AnimatedNumber value={v.balance} className="text-[30px] font-semibold tracking-[-0.04em] leading-none" />
        <span className="text-[15px] text-muted font-medium">{v.token}</span>
        <span className="mono text-[12.5px] text-faint ml-auto">{usd(vaultUsd(v), 0)}</span>
      </div>
      <div className="relative mt-4 flex h-1.5 rounded-full overflow-hidden bg-sunken">
        <span style={{ width: `${(available / total) * 100}%` }} className="bg-orange" />
        <span style={{ width: `${(v.reserved / total) * 100}%` }} className="bg-amber" />
        <span style={{ width: `${(v.pending / total) * 100}%` }} className="bg-burgundy/60" />
      </div>
      <div className="relative mt-2.5 grid grid-cols-3 text-[12px]">
        {[
          ["Available", available, "bg-orange"],
          ["Reserved", v.reserved, "bg-amber"],
          ["Pending", v.pending, "bg-burgundy/60"],
        ].map(([k, val, c]) => (
          <div key={k as string}>
            <div className="flex items-center gap-1.5 text-muted">
              <span className={cn("size-1.5 rounded-full", c as string)} />
              {k}
            </div>
            <div className="mono text-fg mt-0.5">{fmt(val as number)}</div>
          </div>
        ))}
      </div>
      <div className="relative mt-4 pt-4 border-t border-line grid grid-cols-2 gap-3 text-[12.5px]">
        <div>
          <div className="text-muted">Owner</div>
          <div className="flex items-center gap-1.5 mt-0.5">
            {v.ownerKind === "multisig" ? <Users className="size-3.5 text-faint" /> : <Wallet className="size-3.5 text-faint" />}
            {v.owner}
          </div>
        </div>
        <div>
          <div className="text-muted">Linked workflow</div>
          {wf ? (
            <Link href={`/flow-studio?wf=${wf.id}`} className="flex items-center gap-1.5 mt-0.5 text-fg hover:text-orange">
              <Workflow className="size-3.5 text-faint" /> <span className="truncate">{wf.name}</span>
            </Link>
          ) : (
            <div className="mt-0.5 text-faint">None</div>
          )}
        </div>
      </div>
      <div className="relative mt-4 flex gap-2">
        <Button size="sm" className="flex-1 justify-center" onClick={onDeposit}>
          <ArrowDownLeft className="size-3.5" /> Deposit
        </Button>
        <Button size="sm" className="flex-1 justify-center" onClick={onWithdraw} disabled={v.balance <= 0}>
          <ArrowUpRight className="size-3.5" /> Withdraw
        </Button>
      </div>
    </div>
  );
}

export default function VaultsPage() {
  const { data } = useProject();
  const [dep, setDep] = useState<{ open: boolean; id?: string }>({ open: false });
  const [wd, setWd] = useState<{ open: boolean; id?: string }>({ open: false });
  const [newOpen, setNewOpen] = useState(false);
  const aum = data.vaults.reduce((a, v) => a + vaultUsd(v), 0);
  const sum = (f: (v: Vault) => number) => data.vaults.reduce((a, v) => a + (v.token === "SOL" ? f(v) : f(v) / 150), 0);
  const available = sum((v) => Math.max(0, v.balance - v.reserved - v.pending));
  const reserved = sum((v) => v.reserved);
  const pending = sum((v) => v.pending);
  const flows = vaultFlows(data.seed, 12, data.totalRevenue > 0 ? data.totalRevenue / 1284.72 : 0);
  const vaultTx = data.transactions.filter((t) => ["fee_deposit", "manual_deposit", "withdrawal"].includes(t.type));

  return (
    <div>
      <PageHeader
        title="Vaults"
        subtitle="Program-controlled vaults that receive revenue and execute your workflows."
        actions={
          <>
            <Button onClick={() => setNewOpen(true)}>
              <Plus className="size-4" /> New vault
            </Button>
            <Button variant="primary" onClick={() => setDep({ open: true })}>
              <ArrowDownLeft className="size-4" /> Deposit
            </Button>
          </>
        }
      />
      <div className="card grid grid-cols-2 lg:grid-cols-4 divide-x divide-line overflow-hidden">
        {[
          { k: "Total assets under management", v: aum, usd: true, sub: `${data.vaults.length} vaults` },
          { k: "Available balance", v: available, sub: "Withdrawable now" },
          { k: "Reserved balance", v: reserved, sub: "Streams & scheduled payouts" },
          { k: "Pending distributions", v: pending, sub: "Awaiting next execution" },
        ].map((x, i) => (
          <div key={x.k} className={cn("p-5", i >= 2 && "border-t lg:border-t-0 border-line")}>
            <div className="text-[12.5px] text-muted font-medium">{x.k}</div>
            <div className="mt-2 flex items-baseline gap-1.5">
              <AnimatedNumber value={x.v} prefix={x.usd ? "$" : ""} decimals={x.usd ? 0 : 2} className="text-[24px] font-semibold tracking-[-0.035em]" />
              {!x.usd && <span className="text-[13px] text-muted">SOL</span>}
            </div>
            <div className="text-[12px] text-faint mt-1">{x.sub}</div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4">
        {data.vaults.map((v) => (
          <VaultCard key={v.id} v={v} onDeposit={() => setDep({ open: true, id: v.id })} onWithdraw={() => setWd({ open: true, id: v.id })} />
        ))}
      </div>

      <Card className="mt-4">
        <CardHeader
          title="Deposits & withdrawals"
          subtitle="Weekly vault flows, last 12 weeks"
          action={
            <div className="flex items-center gap-3 text-[12px] text-muted">
              <span className="flex items-center gap-1.5"><span className="size-2 rounded-sm bg-orange" /> Deposits</span>
              <span className="flex items-center gap-1.5"><span className="size-2 rounded-sm bg-line-strong" /> Withdrawals</span>
            </div>
          }
        />
        <div className="h-[230px] px-2 pb-3 pt-2">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={flows} margin={{ top: 10, right: 16, left: 4, bottom: 0 }} stackOffset="sign">
              <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
              <XAxis dataKey="week" axisLine={false} tickLine={false} tick={{ fill: "var(--faint)", fontSize: 11.5 }} />
              <YAxis axisLine={false} tickLine={false} width={44} tick={{ fill: "var(--faint)", fontSize: 11.5 }} />
              <ReferenceLine y={0} stroke="var(--line-strong)" />
              <RTooltip
                cursor={{ fill: "var(--surface-hover)" }}
                content={({ active, payload, label }) =>
                  active && payload?.length ? (
                    <div className="glass rounded-[12px] shadow-md px-3 py-2 text-[12px] bg-surface/90">
                      <div className="text-muted mb-1">Week of {label}</div>
                      <div className="mono">+{fmt(Number(payload[0]?.value ?? 0))} SOL in</div>
                      <div className="mono text-muted">{fmt(Number(payload[1]?.value ?? 0))} SOL out</div>
                    </div>
                  ) : null
                }
              />
              <Bar dataKey="deposits" stackId="a" fill="#ff571a" radius={[6, 6, 0, 0]} maxBarSize={28} />
              <Bar dataKey="withdrawals" stackId="a" fill="var(--line-strong)" radius={[0, 0, 6, 6]} maxBarSize={28} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>

      <Card className="mt-4 overflow-hidden">
        <CardHeader title="Vault history" subtitle="Deposits and withdrawals across all vaults" className="pb-3" />
        <TxTable transactions={vaultTx} pageSize={8} />
      </Card>

      <DepositModal open={dep.open} vaultId={dep.id} onClose={() => setDep({ open: false })} />
      <WithdrawModal open={wd.open} vaultId={wd.id} onClose={() => setWd({ open: false })} />
      <NewVaultModal open={newOpen} onClose={() => setNewOpen(false)} />
    </div>
  );
}
