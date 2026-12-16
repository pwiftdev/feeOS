"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ArrowRight, Check, CircleDollarSign, Droplets, ExternalLink, Flame, Rocket, Send, Workflow } from "lucide-react";
import { AnimatedNumber, Badge, Button, Card, CardHeader, LogoMark, Skeleton } from "@/components/ui";
import { DistributionFlow } from "@/components/DistributionFlow";
import { useSession } from "@/components/session/Session";
import { RunDialog } from "@/components/feeos/RunDialog";
import { flowOutputs, LEG_META } from "@/components/feeos/legs";
import { RunRow } from "@/components/feeos/RunRow";
import { Journey } from "@/components/feeos/Journey";
import { Welcome } from "@/components/feeos/Welcome";
import { RoutedChart } from "@/components/feeos/RoutedChart";
import { runStats } from "@/components/feeos/stats";
import { errorMessage, pumpCoin, sol, type Automation, type CoinInfo, type Run } from "@/lib/api";
import { cn, fmt, short, timeAgo } from "@/lib/format";

const DEST_COLORS = ["#ff571a", "#ffab42", "#d93a0a", "#3b6fd8", "#169b62", "#b3261e", "#8a4b2a", "#670f26"];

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

function PathStrip({ version, ran, walletOnly, deployment }: { version: number; ran: boolean; walletOnly: boolean; deployment: Automation | null }) {
  const active = deployment?.state === "active";
  const inSetup = deployment?.state === "setup";
  const steps = [
    { label: `Flow v${version} saved`, done: true },
    { label: "Ran once for real", done: ran || active },
    { label: active ? "Automated" : inSetup ? "Deploy in progress" : "Automate", done: active },
  ];
  const next = active
    ? { href: "/automation", text: "View automation" }
    : inSetup
      ? { href: "/automation", text: "Finish deployment" }
      : !ran
        ? { href: "/flow", text: "Simulate and run it once" }
        : walletOnly
          ? { href: "/automation", text: "Deploy permanently" }
          : { href: "/automation", text: "See what automation needs" };
  return (
    <div className="mt-4 card px-5 py-3.5 flex flex-wrap items-center gap-x-2 gap-y-3">
      {steps.map((st, i) => (
        <div key={st.label} className="flex items-center gap-2">
          {i > 0 && <span className={cn("hidden sm:block w-8 h-px", steps[i - 1].done ? "bg-orange" : "bg-line-strong")} />}
          <span className={cn("flex size-5 items-center justify-center rounded-full text-[10.5px] font-semibold", st.done ? "bg-orange text-white" : "border border-line-strong text-faint")}>
            {st.done ? <Check className="size-3" strokeWidth={3} /> : i + 1}
          </span>
          <span className={cn("text-[13px]", st.done ? "text-fg" : "text-muted")}>{st.label}</span>
        </div>
      ))}
      <div className="flex-1" />
      <Link href={next.href} className="press inline-flex h-8 items-center gap-1 rounded-full bg-orange-soft px-3.5 text-[12.5px] font-medium text-orange hover:bg-orange hover:text-white transition-colors">
        {next.text} <ArrowRight className="size-3.5" />
      </Link>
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
  const [deployment, setDeployment] = useState<Automation | null>(null);

  const load = useCallback(async () => {
    if (!api || !flow) return;
    try {
      const [c, r] = await Promise.all([api.coin(flow.mint), api.runs()]);
      setCoin(c);
      setRuns(r.runs);
      api.automation(flow.mint).then(({ deployment: d }) => setDeployment(d), () => setDeployment(null));
      setError("");
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [api, flow]);
  useEffect(() => void load(), [load]);

  if (loading) return <Skeleton className="h-64 w-full" />;
  if (!session) return <Welcome />;
  if (!flow)
    return flowLoading ? (
      <Skeleton className="h-64 w-full" />
    ) : (
      <Journey />
    );

  const stats = runStats(runs ?? []);
  const claim = claimable ? Number(claimable) / 1e9 : 0;
  const enough = claimable ? BigInt(claimable) >= 2_000_000n : false;
  const graduated = coin?.coin.graduated ?? false;
  const lastRun = (runs ?? []).find((r) => r.steps[0]?.status === "confirmed");
  const destTotal = stats.destinations.reduce((s, d) => s + d.lamports, 0n);

  return (
    <div>
      {error && <p className="mb-3 text-[13px] text-neg">{error}</p>}

      <div className="card relative overflow-hidden">
        <div className="absolute -top-24 -right-24 size-[380px] rounded-full pointer-events-none" style={{ background: "radial-gradient(closest-side, rgba(255,122,26,0.14), rgba(255,122,26,0) 70%)" }} />
        <div className="relative flex flex-wrap items-start justify-between gap-5 px-6 pt-5">
          <div>
            <div className="flex items-center gap-2 text-[13px] text-muted font-medium">
              Claimable creator fees
              {coin && <Badge tone={graduated ? "pos" : "orange"} dot>{graduated ? "PumpSwap" : "Bonding curve"}</Badge>}
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <AnimatedNumber value={claim} decimals={4} className="text-[44px] leading-none font-semibold tracking-[-0.045em]" />
              <span className="text-[18px] font-medium text-muted tracking-[-0.02em]">SOL</span>
            </div>
            <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
              <a href={pumpCoin(flow.mint)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-fg-2 hover:text-fg">
                {flow.name || short(flow.mint)} {flow.symbol && <span className="mono text-muted">${flow.symbol}</span>} <ExternalLink className="size-3" />
              </a>
              <span className="hidden sm:inline text-faint">·</span>
              <span className="text-muted">{fmt(Number(stats.claimed) / 1e9, 4)} SOL routed all-time</span>
              {!enough && <span className="text-muted">· runs need 0.002 SOL</span>}
            </div>
          </div>
          <div className="flex flex-col items-end gap-3">
            <div className="hidden sm:flex items-center gap-2.5 glass rounded-full pl-1.5 pr-3 py-1 shadow-sm">
              <span className="relative">
                <LogoMark size={26} />
                <span className="absolute -inset-1 rounded-full bg-orange/20 blur-md -z-10" />
              </span>
              <span className="text-[12px] font-medium text-fg-2">Flow v{flow.version} {stats.confirmedRuns ? "live" : "saved"}</span>
              <span className="size-1.5 rounded-full bg-pos pulse-dot" />
            </div>
            <div className="flex items-center gap-2">
              <Link href="/flow"><Button><Workflow className="size-4" /> Flow Studio</Button></Link>
              <Button variant="primary" disabled={!enough} onClick={() => { setResume(null); setRunOpen(true); }}>
                <Rocket className="size-4" /> Run flow
              </Button>
            </div>
          </div>
        </div>
        <div className={cn("relative mt-3 -mx-1 pb-3", stats.series.length ? "h-[200px] sm:h-[240px]" : "h-[120px] sm:h-[240px]")}>
          {runs === null ? <div className="px-6 h-full pb-8"><Skeleton className="h-full w-full" /></div> : <RoutedChart series={stats.series} />}
        </div>
      </div>

      <PathStrip
        version={flow.version}
        ran={runs?.some((r) => r.mint === flow.mint && r.flowVersion === flow.version && r.status === "completed") ?? false}
        walletOnly={flow.legs.every((l) => l.type === "wallet")}
        deployment={deployment}
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mt-4">
        <Metric accent icon={<Send />} label="Routed with feeOS" value={Number(stats.claimed) / 1e9} decimals={4} unit="SOL" foot={<span>{stats.confirmedRuns} run{stats.confirmedRuns === 1 ? "" : "s"} · last {lastRun ? timeAgo(+new Date(lastRun.createdAt)) : "never"}</span>} />
        <Metric icon={<Flame />} label={`${flow.symbol ? `$${flow.symbol}` : "Tokens"} burned`} value={stats.burnedTokens} decimals={0} foot="Bought back and burned on-chain" />
        <Metric icon={<CircleDollarSign />} label="USDC delivered" value={stats.usdcExpected} decimals={2} unit="USDC" foot={<span>Expected from quotes · at least <span className="mono">{fmt(stats.usdcAtLeast, 2)}</span></span>} />
        <Metric icon={<Droplets />} label="Added to liquidity" value={Number(stats.liquidityLamports) / 1e9} decimals={4} unit="SOL" foot={graduated ? "Deposited into your PumpSwap pool" : "Starts after your coin graduates"} />
      </div>

      <div className="grid gap-4 mt-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader
            title="Live flow"
            subtitle={claimable ? `What a run would do with the ${sol(claimable)} claimable now` : "Your saved split"}
            action={<Link href="/flow"><Button size="sm"><Workflow className="size-3.5" /> Open Flow Studio <ArrowRight className="size-3.5" /></Button></Link>}
          />
          <div className="px-5 pb-6 pt-6 overflow-x-auto">
            <div className="min-w-[580px]">
              <DistributionFlow outputs={flowOutputs(flow.legs, claimable, graduated)} vaultLabel="Creator fees" vaultSub={claimable ? sol(claimable) : undefined} />
            </div>
          </div>
        </Card>
        <Card>
          <CardHeader title="Where it went" subtitle="Delivered by confirmed transactions" />
          <div className="px-5 pb-5">
            {stats.destinations.length ? (
              <>
                <div className="flex h-2.5 rounded-full overflow-hidden gap-[2px] mb-4">
                  {stats.destinations.map((d, i) => (
                    <span key={d.key} style={{ width: `${destTotal ? Number((d.lamports * 10_000n) / destTotal) / 100 : 0}%`, background: DEST_COLORS[i % DEST_COLORS.length] }} />
                  ))}
                </div>
                <div className="divide-y divide-line">
                  {stats.destinations.map((d, i) => {
                    const Icon = d.type === "keep" ? null : LEG_META[d.type].icon;
                    return (
                      <div key={d.key} className="flex items-center gap-2.5 py-2.5 text-[13px]">
                        <span className="size-2 rounded-full shrink-0" style={{ background: DEST_COLORS[i % DEST_COLORS.length] }} />
                        {Icon && <Icon className="size-3.5 text-muted" />}
                        <span className="flex-1 truncate">{d.label}</span>
                        <span className="mono font-medium">{sol(d.lamports, 4)}</span>
                      </div>
                    );
                  })}
                </div>
              </>
            ) : (
              <div className="py-6 text-center">
                <div className="mx-auto size-10 rounded-[12px] icon-glass flex items-center justify-center text-fg-2"><Send className="size-4" /></div>
                <p className="mt-3 text-[13px] text-muted">Nothing routed yet. After your first run, each destination&apos;s total shows here.</p>
              </div>
            )}
          </div>
        </Card>
      </div>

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
            {runs.slice(0, 5).map((r) => <RunRow key={r.id} run={r} onResume={(run) => { setResume(run); setRunOpen(true); }} />)}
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
          void refreshFlow().then(load);
        }}
      />
    </div>
  );
}
