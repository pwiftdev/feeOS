"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, Download, History } from "lucide-react";
import { Button, Card, Empty, PageHeader, Skeleton } from "@/components/ui";
import { useSession } from "@/components/session/Session";
import { Welcome } from "@/components/feeos/Welcome";
import { RunRow } from "@/components/feeos/RunRow";
import { RunDialog } from "@/components/feeos/RunDialog";
import { errorMessage, type Run } from "@/lib/api";
import { downloadCsv } from "@/lib/csv";

export default function ActivityPage() {
  const { session, loading, api } = useSession();
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [error, setError] = useState("");
  const [resume, setResume] = useState<Run | null>(null);

  const load = useCallback(async () => {
    if (!api || !session) return;
    try {
      setRuns((await api.runs()).runs);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [api, session]);
  useEffect(() => void load(), [load]);

  if (loading) return <Skeleton className="h-64 w-full" />;
  if (!session) return <Welcome />;

  const exportCsv = () =>
    downloadCsv(
      "feeos-runs.csv",
      ["created", "status", "claim_sol", "step", "step_status", "signature"],
      (runs ?? []).flatMap((r) =>
        r.steps.map((s) => [r.createdAt, r.status, Number(r.claimLamports) / 1e9, s.description, s.status, s.signature ?? ""]),
      ),
    );

  return (
    <div className="max-w-[980px]">
      <PageHeader
        title="Activity"
        subtitle="Every run of your flow and each Solana transaction it sent."
        actions={<Button onClick={exportCsv} disabled={!runs?.length}><Download className="size-4" /> Export CSV</Button>}
      />
      {error && <p className="mb-3 text-[13px] text-neg">{error}</p>}
      <Card className="overflow-hidden">
        {runs === null ? (
          <div className="p-5"><Skeleton className="h-24 w-full" /></div>
        ) : runs.length ? (
          <div className="divide-y divide-line">
            {runs.map((r) => <RunRow key={r.id} run={r} onResume={setResume} />)}
          </div>
        ) : (
          <Empty
            icon={<History />}
            title="No runs yet"
            body="Every claim and payout of your flow shows up here, each linked to its Solana transaction. Simulate your flow first, then run it once."
            action={<Link href="/flow"><Button variant="primary">Open Flow Studio <ArrowRight className="size-4" /></Button></Link>}
          />
        )}
      </Card>
      <RunDialog key={resume?.id ?? "none"} open={!!resume} resume={resume} onRetry={setResume} onClose={() => { setResume(null); void load(); }} />
    </div>
  );
}
