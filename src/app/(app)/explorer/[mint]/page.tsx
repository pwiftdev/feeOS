"use client";

import { use, useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { Card, CardHeader, PageHeader, Skeleton } from "@/components/ui";
import { DistributionFlow } from "@/components/DistributionFlow";
import { useSession } from "@/components/session/Session";
import { flowOutputs } from "@/components/feeos/legs";
import { RunRow } from "@/components/feeos/RunRow";
import { errorMessage, pumpCoin, sol, solscanAccount, type ExplorerFlow, type Run } from "@/lib/api";
import { short } from "@/lib/format";

export default function ExplorerCoinPage({ params }: { params: Promise<{ mint: string }> }) {
  const { mint } = use(params);
  const { api } = useSession();
  const [data, setData] = useState<{ flow: ExplorerFlow & { version: number }; runs: Run[] } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!api) return;
    const c = new AbortController();
    api.explorerCoin(mint, c.signal).then(setData).catch((e) => !c.signal.aborted && setError(errorMessage(e)));
    return () => c.abort();
  }, [api, mint]);

  if (error) return <p className="text-[13.5px] text-neg">{error}</p>;
  if (!data) return <Skeleton className="h-64 w-full" />;
  const { flow, runs } = data;
  const done = runs.filter((r) => r.steps[0]?.status === "confirmed");
  const routed = done.reduce((sum, r) => sum + BigInt(r.claimLamports), 0n);
  return (
    <div className="max-w-[980px]">
      <PageHeader
        eyebrow="Public flow"
        title={<>{flow.name || short(flow.mint)} {flow.symbol && <span className="mono text-muted text-[0.7em]">${flow.symbol}</span>}</>}
        subtitle={
          <span className="inline-flex flex-wrap gap-3">
            <a className="inline-flex items-center gap-1 hover:text-fg" href={pumpCoin(flow.mint)} target="_blank" rel="noopener noreferrer">Coin {short(flow.mint)} <ExternalLink className="size-3" /></a>
            <a className="inline-flex items-center gap-1 hover:text-fg" href={solscanAccount(flow.creator)} target="_blank" rel="noopener noreferrer">Creator {short(flow.creator)} <ExternalLink className="size-3" /></a>
          </span>
        }
      />
      <div className="grid gap-4 sm:grid-cols-3 mb-4">
        <Card className="p-5"><div className="text-[13px] text-muted">Routed with feeOS</div><div className="mt-2 mono text-[22px] font-semibold">{sol(routed.toString(), 3)}</div></Card>
        <Card className="p-5"><div className="text-[13px] text-muted">Confirmed runs</div><div className="mt-2 mono text-[22px] font-semibold">{done.length}</div></Card>
        <Card className="p-5"><div className="text-[13px] text-muted">Flow version</div><div className="mt-2 mono text-[22px] font-semibold">{flow.version}</div></Card>
      </div>
      <Card className="mb-4">
        <CardHeader title="Current split" subtitle="How each claim of creator fees is divided" />
        <div className="px-5 pb-6 pt-4 overflow-x-auto"><div className="min-w-[620px]"><DistributionFlow outputs={flowOutputs(flow.legs, null, true)} vaultLabel="Creator fees" /></div></div>
      </Card>
      <Card className="overflow-hidden">
        <CardHeader title="Runs" subtitle="Each step links to its transaction on Solscan" className="pb-3" />
        {runs.length ? <div className="divide-y divide-line border-t border-line">{runs.map((r) => <RunRow key={r.id} run={r} />)}</div> : <p className="px-5 pb-6 text-[13px] text-muted">No runs yet.</p>}
      </Card>
    </div>
  );
}
