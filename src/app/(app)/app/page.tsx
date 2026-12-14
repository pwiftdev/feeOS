"use client";

import Link from "next/link";
import { Download, Pencil, Vault, Send, Zap, CircleCheck, ArrowRight, Workflow } from "lucide-react";
import { Button, Card, CardHeader, PageHeader, AnimatedNumber, Badge } from "@/components/ui";
import { RevenueChart } from "@/components/RevenueChart";
import { DistributionFlow } from "@/components/DistributionFlow";
import { distributionOutputs, mainWorkflow } from "@/components/derive";
import { TxTable } from "@/components/tx";
import { mainVault, useProject } from "@/store/useApp";
import { fmt, usd, SOL_PRICE, timeAgo } from "@/lib/format";
import { downloadCsv } from "@/lib/csv";
import { toast } from "@/store/useToast";

function Metric({ icon, label, value, decimals = 2, unit, foot, accent }: { icon: React.ReactNode; label: string; value: number; decimals?: number; unit?: string; foot: React.ReactNode; accent?: boolean }) {
  return (
    <div className="card p-5 relative overflow-hidden group hover:shadow-sm transition-shadow">
      <div className="flex items-center justify-between">
        <span className="text-[13px] text-muted font-medium">{label}</span>
        <span className={accent ? "glass-orange size-8 rounded-[10px] flex items-center justify-center text-white [&>svg]:size-4 [&>svg]:relative [&>svg]:z-[1]" : "icon-glass size-8 rounded-[10px] flex items-center justify-center text-fg-2 [&>svg]:size-4"}>{icon}</span>
      </div>
      <div className="mt-3 flex items-baseline gap-1.5">
        <AnimatedNumber value={value} decimals={decimals} className="text-[26px] font-semibold tracking-[-0.035em] leading-none" />
        {unit && <span className="text-[14px] text-muted font-medium">{unit}</span>}
      </div>
      <div className="mt-2.5 text-[12.5px] text-muted">{foot}</div>
    </div>
  );
}

export default function OverviewPage() {
  const { project, data } = useProject();
  const vault = mainVault(data);
  const outputs = distributionOutputs(data);
  const wf = mainWorkflow(data);
  const activeAutomations = data.automations.filter((a) => a.enabled).length;
  const successRate = data.automations.length ? data.automations.reduce((a, b) => a + b.successRate * b.runs, 0) / Math.max(1, data.automations.reduce((a, b) => a + b.runs, 0)) : 100;
  const lastRun = Math.max(0, ...data.automations.map((a) => a.lastRun ?? 0));

  const exportCsv = () => {
    downloadCsv(
      `${project.slug}-transactions.csv`,
      ["time", "type", "label", "counterparty", "amount", "token", "status", "signature"],
      data.transactions.map((t) => [new Date(t.time).toISOString(), t.type, t.label, t.counterparty, t.amount, t.token, t.status, t.signature]),
    );
    toast.success("Export ready", `${data.transactions.length} transactions exported as CSV.`);
  };

  return (
    <div>
      <PageHeader
        title="Overview"
        subtitle="Manage your project's revenue and automated distributions."
        actions={
          <>
            <Button onClick={exportCsv}>
              <Download className="size-4" /> Export
            </Button>
            <Link href="/flow-studio">
              <Button variant="primary">
                <Pencil className="size-4" /> Edit flow
              </Button>
            </Link>
          </>
        }
      />

      <RevenueChart />

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mt-4">
        <Metric
          accent
          icon={<Vault />}
          label="Vault balance"
          value={vault.balance}
          unit="SOL"
          foot={
            <span className="flex items-center gap-1.5">
              <span className="mono">{usd(vault.balance * SOL_PRICE, 0)}</span> · <span className="mono text-orange-deep dark:text-orange-bright">{fmt(vault.pending)} SOL</span> pending
            </span>
          }
        />
        <Metric icon={<Send />} label="Total distributed" value={data.totalDistributed} unit="SOL" foot={<span>Across {outputs.length} recipients · <span className="mono">{usd(data.totalDistributed * SOL_PRICE, 0)}</span></span>} />
        <Metric icon={<Zap />} label="Active automations" value={activeAutomations} decimals={0} foot={<span>{data.automations.length} configured · last run {lastRun ? timeAgo(lastRun) : "never"}</span>} />
        <Metric icon={<CircleCheck />} label="Successful executions" value={data.executions} decimals={0} foot={<span><span className="mono text-pos">{fmt(successRate, 1)}%</span> success rate</span>} />
      </div>

      <Card className="mt-4">
        <CardHeader
          title="Revenue distribution"
          subtitle={
            <span className="flex items-center gap-2">
              {wf?.name}
              <Badge tone={wf?.status === "active" ? "pos" : "neutral"} dot>
                {wf?.status === "active" ? "Active" : "Draft"}
              </Badge>
            </span>
          }
          action={
            <Link href="/flow-studio">
              <Button size="sm">
                <Workflow className="size-3.5" /> Open Flow Studio <ArrowRight className="size-3.5" />
              </Button>
            </Link>
          }
        />
        <div className="px-5 pb-6 pt-6">
          {outputs.length ? (
            <DistributionFlow outputs={outputs} vaultLabel="feeOS Vault" vaultSub={`${fmt(vault.balance)} SOL`} />
          ) : (
            <div className="text-[13px] text-muted py-8 text-center">This workflow has no percentage split yet. Open Flow Studio to configure one.</div>
          )}
        </div>
      </Card>

      <Card className="mt-4 overflow-hidden">
        <CardHeader
          title="Recent activity"
          subtitle="Deposits, distributions and conversions from your vaults"
          action={
            <Link href="/transactions">
              <Button size="sm" variant="ghost">
                View all <ArrowRight className="size-3.5" />
              </Button>
            </Link>
          }
          className="pb-3"
        />
        <TxTable transactions={data.transactions} pageSize={5} compact />
      </Card>
    </div>
  );
}
