"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight, Compass } from "lucide-react";
import { Button, Card, PageHeader, Skeleton, TokenAvatar } from "@/components/ui";
import { useSession } from "@/components/session/Session";
import { legTitle } from "@/components/feeos/legs";
import { errorMessage, sol, type ExplorerFlow } from "@/lib/api";
import { short, timeAgo } from "@/lib/format";

export default function ExplorerPage() {
  const { api } = useSession();
  const [flows, setFlows] = useState<ExplorerFlow[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!api) return;
    const c = new AbortController();
    api.explorer(c.signal).then((d) => setFlows(d.flows)).catch((e) => !c.signal.aborted && setError(errorMessage(e)));
    return () => c.abort();
  }, [api]);

  return (
    <div className="max-w-[980px]">
      <PageHeader title="Explorer" subtitle="Every coin routing its creator fees with feeOS, its split and its on-chain runs." />
      {error && <p className="mb-3 text-[13px] text-neg">{error}</p>}
      {flows === null && !error ? (
        <Skeleton className="h-40 w-full" />
      ) : flows?.length ? (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
          {flows.map((f) => (
            <Link key={f.mint} href={`/explorer/${f.mint}`} className="block min-w-0">
              <Card className="p-4 flex items-center gap-3 sm:gap-4 hover:border-line-strong transition-colors">
                <TokenAvatar name={f.symbol || f.name || f.mint} hue={(f.mint.charCodeAt(0) * 37) % 360} size={40} />
                <div className="flex-1 min-w-0">
                  <div className="text-[14.5px] font-semibold">{f.name || short(f.mint)} {f.symbol && <span className="mono text-[12.5px] text-muted font-normal">${f.symbol}</span>}</div>
                  <div className="text-[12.5px] text-muted truncate">{f.legs.map((l) => `${legTitle(l)} ${l.bps / 100}%`).join(" · ")}</div>
                </div>
                <div className="text-right">
                  <div className="mono text-[14px] font-semibold">{sol(f.routedLamports, 2)}</div>
                  <div className="text-[12px] text-muted">{f.runs} run{f.runs === 1 ? "" : "s"}{f.lastRunAt ? ` · ${timeAgo(new Date(f.lastRunAt).getTime())}` : ""}</div>
                </div>
                <ArrowRight className="hidden sm:block size-4 text-faint" />
              </Card>
            </Link>
          ))}
        </div>
      ) : (
        <Card className="p-8 text-center">
          <Compass className="size-7 mx-auto text-orange" />
          <p className="mt-3 text-[13.5px] text-muted">No coins route their fees with feeOS yet. Be the first.</p>
          <Link href="/flow" className="inline-block mt-4"><Button variant="primary">Design your flow <ArrowRight className="size-4" /></Button></Link>
        </Card>
      )}
    </div>
  );
}
