"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Download, Search, ArrowDownLeft, ArrowUpRight, Fuel, TriangleExclamationPoint } from "lucide-react";
import { Button, Card, Input, PageHeader } from "@/components/ui";
import { TxTable } from "@/components/tx";
import { useProject } from "@/store/useApp";
import { downloadCsv } from "@/lib/csv";
import { fmt, toUsd, usd, DAY } from "@/lib/format";
import { toast } from "@/store/useToast";

function TransactionsInner() {
  const { project, data } = useProject();
  const [q, setQ] = useState("");
  const params = useSearchParams();
  const since = Date.now() - 30 * DAY;
  const recent = data.transactions.filter((t) => t.time >= since);
  const inflow = recent.filter((t) => t.amount > 0 && t.type !== "swap").reduce((a, t) => a + toUsd(t.amount, t.token), 0);
  const outflow = recent.filter((t) => t.amount < 0).reduce((a, t) => a + toUsd(-t.amount, t.token), 0);
  const fees = data.transactions.reduce((a, t) => a + t.fee, 0);
  const failed = data.transactions.filter((t) => t.status === "failed").length;

  return (
    <div>
      <PageHeader
        title="Transactions"
        subtitle="Every deposit, distribution, conversion and withdrawal across your vaults."
        actions={
          <Button
            onClick={() => {
              downloadCsv(
                `${project.slug}-transactions.csv`,
                ["time", "type", "label", "counterparty", "amount", "token", "usd", "status", "fee_sol", "signature"],
                data.transactions.map((t) => [new Date(t.time).toISOString(), t.type, t.label, t.counterparty, t.amount, t.token, Number(toUsd(t.amount, t.token).toFixed(2)), t.status, Number(t.fee.toFixed(6)), t.signature]),
              );
              toast.success("Export ready", `${data.transactions.length} transactions exported as CSV.`);
            }}
          >
            <Download className="size-4" /> Export CSV
          </Button>
        }
      />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { icon: <ArrowDownLeft />, k: "Inflows · 30D", v: usd(inflow, 0), tone: "text-pos bg-pos-soft" },
          { icon: <ArrowUpRight />, k: "Outflows · 30D", v: usd(outflow, 0), tone: "text-orange bg-orange-soft" },
          { icon: <Fuel />, k: "Network fees paid", v: `${fmt(fees, 5)} SOL`, tone: "text-info bg-info-soft" },
          { icon: <TriangleExclamationPoint />, k: "Failed · retried", v: String(failed), tone: "text-neg bg-neg-soft" },
        ].map((s) => (
          <div key={s.k} className="card p-4 flex items-center gap-3">
            <span className={`size-9 rounded-[11px] flex items-center justify-center [&>svg]:size-4 ${s.tone}`}>{s.icon}</span>
            <div>
              <div className="text-[12px] text-muted">{s.k}</div>
              <div className="mono text-[17px] font-semibold tracking-[-0.02em]">{s.v}</div>
            </div>
          </div>
        ))}
      </div>
      <Card className="mt-4 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-4 pb-3">
          <div>
            <h3 className="text-[14.5px] font-semibold tracking-[-0.01em]">All transactions</h3>
            <p className="text-[12.5px] text-muted mt-0.5">{data.transactions.length} simulated transactions</p>
          </div>
          <Input prefix={<Search className="size-4" />} placeholder="Search label, recipient or signature" value={q} onChange={(e) => setQ(e.target.value)} className="w-full sm:w-[320px]" />
        </div>
        <TxTable transactions={data.transactions} pageSize={12} query={q} initialOpenId={params.get("tx")} />
      </Card>
    </div>
  );
}

export default function TransactionsPage() {
  return (
    <Suspense fallback={null}>
      <TransactionsInner />
    </Suspense>
  );
}
