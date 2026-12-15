"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ArrowRight, Coins, ExternalLink, Flame, History, Play, Send, Wallet, Workflow } from "lucide-react";
import { Badge, Button, Card, CardHeader, PageHeader, Skeleton } from "@/components/ui";
import { DistributionFlow } from "@/components/DistributionFlow";
import { useSession } from "@/components/session/Session";
import { RunDialog } from "@/components/feeos/RunDialog";
import { flowOutputs } from "@/components/feeos/legs";
import { RunRow } from "@/components/feeos/RunRow";
import { Welcome } from "@/components/feeos/Welcome";
import { errorMessage, pumpCoin, sol, type CoinInfo, type Run } from "@/lib/api";
import { short, timeAgo } from "@/lib/format";

function Metric({ icon, label, value, foot }: { icon: React.ReactNode; label: string; value: React.ReactNode; foot?: React.ReactNode }) {
  return (
    <div className="card p-5">
      <div className="flex items-center justify-between">
        <span className="text-[13px] text-muted font-medium">{label}</span>
        <span className="icon-glass size-8 rounded-[10px] flex items-center justify-center text-fg-2 [&>svg]:size-4">{icon}</span>
      </div>
      <div className="mt-3 text-[24px] font-semibold tracking-[-0.035em] leading-none mono">{value}</div>
      {foot && <div className="mt-2.5 text-[12.5px] text-muted">{foot}</div>}
    </div>
  );
}

export default function OverviewPage() {
  const { session, loading, flow, claimable, api, flowLoading, refreshFlow } = useSession();
  const [coin, setCoin] = useState<CoinInfo | null>(null);
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [runOpen, setRunOpen] = useState(false);
  const [resume, setResume] = useState<Run | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!api || !flow) return;
    try {
      const [c, r] = await Promise.all([api.coin(flow.mint), api.runs()]);
      setCoin(c);
      setRuns(r.runs);
      setError("");
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [api, flow]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) return <Skeleton className="h-64 w-full" />;
  if (!session) return <Welcome />;
  if (!flow)
    return flowLoading ? (
      <Skeleton className="h-64 w-full" />
    ) : (
      <div>
        <PageHeader title="Overview" subtitle="Signed in. One step left before your first run." />
        <Card className="p-8 text-center">
          <Workflow className="size-8 mx-auto text-orange" />
          <h2 className="mt-3 text-[17px] font-semibold">Set up your flow</h2>
          <p className="mt-1 text-[13.5px] text-muted max-w-md mx-auto">
            Choose your Pump.fun coin and decide where its creator fees go. You can change it any time.
          </p>
          <Link href="/flow" className="inline-block mt-5">
            <Button variant="primary">Design your flow <ArrowRight className="size-4" /></Button>
          </Link>
        </Card>
      </div>
    );

  const done = (runs ?? []).filter((r) => r.steps[0]?.status === "confirmed");
  const routed = done.reduce((sum, r) => sum + BigInt(r.claimLamports), 0n);
  const burned = done.filter((r) => r.steps.some((s) => s.kind === "buyback" && s.status === "confirmed")).length;
  const enough = claimable ? BigInt(claimable) >= 2_000_000n : false;
  const graduated = coin?.coin.graduated ?? false;

  return (
    <div>
      <PageHeader
        title="Overview"
        subtitle={
          <span className="inline-flex flex-wrap items-center gap-2">
            {flow.name || "Your coin"} {flow.symbol && <span className="mono">${flow.symbol}</span>}
            <a href={pumpCoin(flow.mint)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 mono text-[12px] text-muted hover:text-fg">
              {short(flow.mint)} <ExternalLink className="size-3" />
            </a>
            {coin && <Badge tone={graduated ? "pos" : "orange"} dot>{graduated ? "On PumpSwap" : "Bonding curve"}</Badge>}
          </span>
        }
        actions={
          <>
            <Link href="/flow"><Button>Edit flow</Button></Link>
            <Button variant="primary" disabled={!enough} onClick={() => { setResume(null); setRunOpen(true); }}>
              <Play className="size-4" /> Run flow
            </Button>
          </>
        }
      />
      {error && <p className="mb-3 text-[13px] text-neg">{error}</p>}

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <Metric
          icon={<Coins />}
          label="Claimable now"
          value={claimable === null ? "—" : sol(claimable)}
          foot={enough ? <span className="text-pos">Ready to run</span> : "Runs need at least 0.002 SOL"}
        />
        <Metric icon={<Send />} label="Routed with feeOS" value={sol(routed.toString())} foot={`Across ${done.length} run${done.length === 1 ? "" : "s"}`} />
        <Metric icon={<Flame />} label="Buyback runs" value={burned} foot="Runs that bought and burned" />
        <Metric
          icon={<History />}
          label="Last run"
          value={done[0] ? timeAgo(new Date(done[0].createdAt).getTime()) : "Never"}
          foot={<button className="hover:text-fg" onClick={() => void refreshFlow().then(load)}>Refresh balances</button>}
        />
      </div>

      <Card className="mt-4">
        <CardHeader
          title="Where your fees go"
          subtitle={`Flow version ${flow.version} · amounts preview the next run from what is claimable now`}
          action={<Link href="/flow"><Button size="sm"><Workflow className="size-3.5" /> Edit</Button></Link>}
        />
        <div className="px-5 pb-6 pt-6 overflow-x-auto">
          <div className="min-w-[620px]">
            <DistributionFlow outputs={flowOutputs(flow.legs, claimable, graduated)} vaultLabel="Creator fees" vaultSub={claimable ? sol(claimable) : undefined} />
          </div>
        </div>
      </Card>

      <Card className="mt-4 overflow-hidden">
        <CardHeader
          title="Recent runs"
          subtitle="Every step links to its Solana transaction"
          action={<Link href="/activity"><Button size="sm" variant="ghost">View all <ArrowRight className="size-3.5" /></Button></Link>}
          className="pb-3"
        />
        {runs === null ? (
          <div className="p-5"><Skeleton className="h-16 w-full" /></div>
        ) : runs.length ? (
          <div className="divide-y divide-line border-t border-line">
            {runs.slice(0, 5).map((r) => (
              <RunRow key={r.id} run={r} onResume={(run) => { setResume(run); setRunOpen(true); }} />
            ))}
          </div>
        ) : (
          <p className="px-5 pb-6 text-[13px] text-muted">No runs yet. When fees build up, press Run flow.</p>
        )}
      </Card>

      <RunDialog
        key={resume?.id ?? "new"}
        open={runOpen}
        resume={resume}
        onRetry={(run) => setResume(run)}
        onClose={() => {
          setRunOpen(false);
          setResume(null);
          void load();
        }}
      />
    </div>
  );
}
