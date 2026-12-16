"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { CircleAlert, CircleCheck, ExternalLink, LoaderCircle, Plus, Trash2 } from "lucide-react";
import { Badge, Button, Card, CardHeader, Field, Input, PageHeader, Skeleton } from "@/components/ui";
import { DistributionFlow } from "@/components/DistributionFlow";
import { useSession } from "@/components/session/Session";
import { flowOutputs, LEG_META } from "@/components/feeos/legs";
import { ApiError, errorMessage, pumpCoin, sol, type CoinInfo, type Leg, type LegType } from "@/lib/api";
import { cn, short } from "@/lib/format";
import { toast } from "@/store/useToast";

interface Row {
  key: number;
  type: LegType;
  label: string;
  address: string;
  percent: string;
}

let keySeq = 1;
const row = (type: LegType, percent: string, label = "", address = ""): Row => ({ key: keySeq++, type, label, address, percent });

const PRESETS: { name: string; note: string; rows: () => Row[] }[] = [
  {
    name: "$FEE strategy",
    note: "20% buyback & burn · 20% USDC treasury · 60% liquidity",
    rows: () => [row("buyback_burn", "20"), row("usdc", "20", "Treasury"), row("liquidity", "60")],
  },
  { name: "Buyback & burn", note: "50% buys back and burns, 50% stays with you", rows: () => [row("buyback_burn", "50")] },
  {
    name: "Team & treasury",
    note: "30% to a team wallet, 20% to a USDC treasury",
    rows: () => [row("wallet", "30", "Team"), row("usdc", "20", "Treasury")],
  },
];

const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

function toBps(percent: string) {
  const value = Number(percent);
  return Number.isFinite(value) ? Math.round(value * 100) : NaN;
}

function toRows(legs: Leg[]): Row[] {
  return legs.map((leg) =>
    row(leg.type, String(leg.bps / 100), "label" in leg ? leg.label : "", "address" in leg ? leg.address : ""),
  );
}

const BLOCKERS: Record<string, string> = {
  not_creator: "Your connected wallet did not create this coin. Connect the creator wallet to route its fees.",
  fee_sharing_coin: "This coin uses Pump.fun fee sharing, so Pump already splits its fees between shareholders. feeOS routes coins whose creator wallet receives fees directly.",
  non_sol_quote: "This coin trades against a token other than SOL. feeOS routes SOL creator fees for now.",
};

export function FlowForm() {
  const { session, loading, flow, api, refreshFlow, flowLoading } = useSession();
  const [mint, setMint] = useState("");
  const [coin, setCoin] = useState<CoinInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [coinError, setCoinError] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [loaded, setLoaded] = useState(false);

  async function check(target = mint.trim()) {
    if (!api) return;
    setCoinError("");
    setCoin(null);
    if (!ADDRESS.test(target)) {
      setCoinError("Paste the coin's mint address from Pump.fun.");
      return;
    }
    setChecking(true);
    try {
      setCoin(await api.coin(target));
    } catch (e) {
      setCoinError(errorMessage(e));
    } finally {
      setChecking(false);
    }
  }

  useEffect(() => {
    if (loaded || flowLoading || !session) return;
    setLoaded(true);
    if (flow) {
      setMint(flow.mint);
      setRows(toRows(flow.legs));
      void check(flow.mint);
    } else setRows(PRESETS[0].rows());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flow, flowLoading, session, loaded]);

  const legs = useMemo<Leg[]>(
    () =>
      rows.map((r) =>
        r.type === "wallet" || r.type === "usdc"
          ? { type: r.type, label: r.label.trim(), address: r.address.trim(), bps: toBps(r.percent) }
          : { type: r.type, bps: toBps(r.percent) },
      ),
    [rows],
  );
  const total = legs.reduce((sum, l) => sum + (Number.isFinite(l.bps) ? l.bps : 0), 0);
  const problems = rows.flatMap((r, i) => {
    const out: string[] = [];
    const bps = legs[i].bps;
    if (!Number.isFinite(bps) || bps < 1) out.push(`${LEG_META[r.type].name}: enter a share of at least 0.01%.`);
    if ((r.type === "wallet" || r.type === "usdc") && !r.label.trim()) out.push(`${LEG_META[r.type].name}: add a name.`);
    if ((r.type === "wallet" || r.type === "usdc") && !ADDRESS.test(r.address.trim()))
      out.push(`${r.label || LEG_META[r.type].name}: enter a valid Solana wallet address.`);
    if ((r.type === "wallet" || r.type === "usdc") && r.address.trim() === session?.wallet)
      out.push(`${r.label || LEG_META[r.type].name}: your own wallet already keeps the unassigned share.`);
    return out;
  });
  if (!rows.length) problems.push("Add at least one destination.");
  if (total > 10_000) problems.push("Shares add up to more than 100%.");
  const graduated = coin?.coin.graduated ?? false;
  const changed = useMemo(() => {
    if (!flow) return true;
    const canon = (ls: Leg[]) => JSON.stringify(ls.map((l) => [l.type, l.bps, "label" in l ? l.label : "", "address" in l ? l.address : ""]));
    return flow.mint !== (coin?.coin.mint ?? flow.mint) || canon(flow.legs) !== canon(legs);
  }, [flow, coin, legs]);
  const canSave = !!coin && !coin.blocker && !problems.length && !saving && changed;

  async function save() {
    if (!api || !coin) return;
    setSaving(true);
    setSaveError("");
    try {
      await api.saveFlow(coin.coin.mint, legs);
      await refreshFlow();
      toast.success("Flow saved", "Runs from now on use this split.");
    } catch (e) {
      setSaveError(e instanceof ApiError ? e.message : errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  if (loading || !session) return <Skeleton className="h-64 w-full" />;

  const has = (t: LegType) => rows.some((r) => r.type === t);
  const update = (key: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  return (
    <div className="max-w-[980px]">
      <PageHeader
        title="Flow"
        subtitle="Decide where your creator fees go each time you run the flow. Whatever you don't assign stays in your wallet."
        actions={
          <Button variant="primary" disabled={!canSave} loading={saving} onClick={() => void save()}>
            {!flow ? "Save flow" : changed ? "Save changes" : "Saved"}
          </Button>
        }
      />

      <Card className="mb-4">
        <CardHeader title="1 · Your coin" subtitle="The Pump.fun coin your wallet created. Pump pays creator fees for all your coins into one creator vault, and a run claims all of it." />
        <div className="px-5 pb-5">
          <div className="flex gap-2">
            <Input
              mono
              value={mint}
              onChange={(e) => setMint(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void check()}
              placeholder="Coin mint address, e.g. …pump"
              aria-label="Coin mint address"
            />
            <Button onClick={() => void check()} loading={checking}>Check</Button>
          </div>
          {coinError && <p className="mt-2 text-[12.5px] text-neg">{coinError}</p>}
          {checking && !coin && (
            <p className="mt-3 flex items-center gap-2 text-[12.5px] text-muted"><LoaderCircle className="size-3.5 animate-spin" /> Reading Pump.fun accounts on Solana…</p>
          )}
          {coin && (
            <div className={cn("mt-3 rounded-[14px] border p-3.5", coin.blocker ? "border-neg/30 bg-neg/5" : "border-line bg-surface-2")}>
              <div className="flex flex-wrap items-center gap-2">
                {coin.blocker ? <CircleAlert className="size-4 text-neg" /> : <CircleCheck className="size-4 text-pos" />}
                <span className="text-[14px] font-semibold">{coin.coin.name || "Unnamed coin"}</span>
                {coin.coin.symbol && <span className="mono text-[12.5px] text-muted">${coin.coin.symbol}</span>}
                <Badge tone={graduated ? "pos" : "orange"} dot>{graduated ? "On PumpSwap" : coin.coin.phase === "migrating" ? "Migrating" : "Bonding curve"}</Badge>
                <a href={pumpCoin(coin.coin.mint)} target="_blank" rel="noopener noreferrer" className="ml-auto inline-flex items-center gap-1 text-[12px] text-muted hover:text-fg">
                  pump.fun <ExternalLink className="size-3" />
                </a>
              </div>
              <div className="mt-1.5 text-[12.5px] text-muted">
                Creator <span className="mono">{short(coin.coin.creator, 5, 5)}</span>
                {coin.claimableLamports !== null && <> · {sol(coin.claimableLamports)} claimable now</>}
              </div>
              {coin.blocker && <p className="mt-2 text-[12.5px] text-neg">{BLOCKERS[coin.blocker]}</p>}
            </div>
          )}
        </div>
      </Card>

      <Card className="mb-4">
        <CardHeader
          title="2 · Destinations"
          subtitle="Up to 8. Shares are of each claim, in percent."
          action={<span className={cn("mono text-[13px] whitespace-nowrap", total > 10_000 ? "text-neg" : "text-muted")}>{(total / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}% assigned</span>}
        />
        <div className="px-5 pb-5 space-y-3">
          <div className="flex flex-wrap gap-2">
            <span className="text-[12px] text-faint self-center mr-1">Start from</span>
            {PRESETS.map((p) => (
              <button key={p.name} onClick={() => setRows(p.rows())} title={p.note} className="press rounded-full border border-line px-3 h-8 text-[12.5px] hover:bg-hover">
                {p.name}
              </button>
            ))}
          </div>
          {rows.map((r) => {
            const meta = LEG_META[r.type];
            const Icon = meta.icon;
            const needsAddress = r.type === "wallet" || r.type === "usdc";
            return (
              <div key={r.key} className="rounded-[14px] border border-line bg-surface p-3.5">
                <div className="flex items-start gap-3">
                  <span className="icon-glass size-9 rounded-[11px] flex items-center justify-center text-fg-2 [&>svg]:size-4 shrink-0"><Icon /></span>
                  <div className="flex-1 min-w-0">
                    <div className="text-[13.5px] font-semibold">{meta.name}</div>
                    <div className="text-[12px] text-muted">{meta.blurb}</div>
                    {r.type === "liquidity" && coin && !graduated && (
                      <div className="mt-1 text-[12px] text-warn">Your coin has not graduated yet, so this share stays in your wallet until it does.</div>
                    )}
                  </div>
                  <div className="w-[104px] shrink-0">
                    <Input value={r.percent} onChange={(e) => update(r.key, { percent: e.target.value.replace(/[^0-9.]/g, "") })} suffix="%" inputMode="decimal" mono aria-label={`${meta.name} share`} />
                  </div>
                  <button onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} className="press p-2 rounded-lg text-muted hover:text-neg hover:bg-hover" aria-label={`Remove ${meta.name}`}>
                    <Trash2 className="size-4" />
                  </button>
                </div>
                {needsAddress && (
                  <div className="mt-3 grid gap-2 sm:grid-cols-[180px_1fr] sm:pl-12">
                    <Field label="Name">
                      <Input value={r.label} maxLength={40} onChange={(e) => update(r.key, { label: e.target.value })} placeholder={r.type === "usdc" ? "Treasury" : "Team"} />
                    </Field>
                    <Field label={r.type === "usdc" ? "Wallet that receives USDC" : "Wallet address"}>
                      <Input mono value={r.address} onChange={(e) => update(r.key, { address: e.target.value.trim() })} placeholder="Solana wallet address" />
                    </Field>
                  </div>
                )}
              </div>
            );
          })}
          {rows.length < 8 && (
            <div className="flex flex-wrap gap-2 pt-1">
              {(Object.keys(LEG_META) as LegType[]).map((t) => {
                const single = t === "buyback_burn" || t === "liquidity" || t === "holder_rewards";
                return (
                  <Button key={t} size="sm" disabled={single && has(t)} onClick={() => setRows((rs) => [...rs, row(t, "10", t === "usdc" ? "Treasury" : t === "wallet" ? "" : "")])}>
                    <Plus className="size-3.5" /> {LEG_META[t].name}
                  </Button>
                );
              })}
            </div>
          )}
          {problems.length > 0 && rows.length > 0 && (
            <ul className="text-[12.5px] text-neg list-disc pl-5 space-y-0.5">
              {problems.map((p) => <li key={p}>{p}</li>)}
            </ul>
          )}
          {saveError && <p className="text-[12.5px] text-neg">{saveError}</p>}
        </div>
      </Card>

      <Card>
        <CardHeader
          title="3 · Preview"
          subtitle={coin?.claimableLamports ? `What a run would do with the ${sol(coin.claimableLamports)} claimable now. Shares below their minimum stay in your wallet.` : "Check your coin to preview amounts."}
        />
        <div className="px-5 pb-6 pt-4 overflow-x-auto">
          <div className="min-w-[620px]">
            <DistributionFlow
              outputs={flowOutputs(
                legs.map((l) => ({ ...l, bps: Number.isFinite(l.bps) ? l.bps : 0 })) as Leg[],
                coin && !coin.blocker ? coin.claimableLamports : null,
                graduated,
              )}
              vaultLabel="Creator fees"
              vaultSub={coin?.claimableLamports ? sol(coin.claimableLamports) : undefined}
            />
          </div>
          {flow && (
            <p className="mt-5 text-[12.5px] text-muted">
              Saved flow is version {flow.version}. <Link href="/app" className="text-orange hover:underline">Go to Overview</Link> to run it.
            </p>
          )}
        </div>
      </Card>
    </div>
  );
}
