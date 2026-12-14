"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { motion } from "framer-motion";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip as RTooltip, XAxis, YAxis } from "recharts";
import { ArrowRight, Globe, Link as LinkIcon, Lock, LockOpen, TriangleExclamationPoint, Rocket, ShieldCheck, Vault as VaultIcon, UserRound, Copy, Workflow } from "lucide-react";
import { useApp, commitmentRemaining, mainVault } from "@/store/useApp";
import { AnimatedNumber, Badge, Button, Card, CardHeader, CopyButton, LogoMark, TokenAvatar, XLogo, useCopy, Segmented } from "@/components/ui";
import { DistributionFlow } from "@/components/DistributionFlow";
import { distributionOutputs, mainSplit, mainWorkflow } from "@/components/derive";
import { TxDrawer, TxIcon, StatusBadge } from "@/components/tx";
import { revenueSeries, ageDaysFor } from "@/lib/mock";
import { dateFmt, fmt, short, timeAgo, usd, SOL_PRICE, DAY, toUsd } from "@/lib/format";
import { projectWebsite, projectSocialLink } from "@/lib/project-links";
import type { Transaction } from "@/lib/types";

export default function PublicProjectPage() {
  const { slug } = useParams<{ slug: string }>();
  const project = useApp((s) => s.projects.find((p) => p.slug === slug && p.isPublic));
  const data = useApp((s) => (project ? s.data[project.id] : undefined));
  const [tx, setTx] = useState<Transaction | null>(null);
  const [tab, setTab] = useState<"distributions" | "revenue">("distributions");
  const { copy } = useCopy();

  const series = useMemo(() => {
    if (!project || !data) return [];
    const s = revenueSeries(data.seed, data.baselineRevenue, ageDaysFor(project.id, project.createdAt), Math.max(0, data.totalRevenue - data.baselineRevenue));
    const days: { t: number; v: number }[] = [];
    let cum = 0;
    for (let i = 0; i < s.length; i += 24) {
      cum += s.slice(i, i + 24).reduce((a, b) => a + b, 0);
      days.push({ t: Date.now() - (s.length - i) * 3_600_000, v: +cum.toFixed(2) });
    }
    return days;
  }, [project, data]);

  if (!project || !data)
    return (
      <div className="min-h-screen flex flex-col items-center justify-center text-center p-6">
        <LogoMark size={48} />
        <h1 className="mt-5 text-[22px] font-semibold tracking-[-0.03em]">Project not found</h1>
        <p className="text-[13.5px] text-muted mt-1">No public feeOS project exists at /project/{slug}.</p>
        <Link href="/explorer" className="mt-5">
          <Button>Browse public projects</Button>
        </Link>
      </div>
    );

  const website = projectWebsite(project.website);
  const socialLink = projectSocialLink(project.x);
  const vault = mainVault(data);
  const outputs = distributionOutputs(data);
  const wf = mainWorkflow(data);
  const split = mainSplit(data);
  const pageUrl = typeof window !== "undefined" ? `${window.location.origin}/project/${project.slug}` : `/project/${project.slug}`;
  const distTx = data.transactions.filter((t) => ["distribution", "liquidity", "swap"].includes(t.type)).slice(0, 10);
  const revTx = data.transactions.filter((t) => ["fee_deposit", "manual_deposit"].includes(t.type)).slice(0, 10);
  const shareText = `${project.name} ($${project.ticker}) routes its creator revenue transparently with feeOS: ${(split?.data.outputs ?? []).map((o) => `${o.pct}% ${o.label}`).join(", ")}.`;

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-20 h-[60px] bg-bg/80 backdrop-blur-xl border-b border-line">
        <div className="max-w-[1180px] mx-auto h-full px-5 flex items-center gap-3">
          <Link href="/" className="flex items-center gap-2" aria-label="feeOS home">
            <LogoMark size={26} />
            <span className="text-[18px] font-bold tracking-[-0.045em]">feeOS</span>
          </Link>
          <span className="text-faint">/</span>
          <span className="text-[13.5px] text-muted">Transparency</span>
          <div className="flex-1" />
          <span className="hidden sm:inline-flex items-center h-7 px-2.5 rounded-full border border-dashed border-orange/40 text-[11.5px] font-medium text-orange-deep dark:text-orange-bright bg-orange-soft/60">Simulated data</span>
          <Link href="/app">
            <Button size="sm" variant="dark">
              Open feeOS <ArrowRight className="size-3.5" />
            </Button>
          </Link>
        </div>
      </header>

      <main className="max-w-[1180px] mx-auto px-5 pb-16">
        <section className="relative pt-10 pb-8">
          <div className="absolute inset-x-0 -top-10 h-72 pointer-events-none ambient-orange opacity-80" />
          <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="relative flex flex-wrap items-end justify-between gap-6">
            <div className="flex items-center gap-4">
              <TokenAvatar name={project.name} hue={project.hue} size={68} isFeeOS={project.id === "p_feeos"} className="drop-shadow-[0_10px_20px_rgba(217,58,10,0.25)]" />
              <div>
                <div className="flex items-center gap-2.5">
                  <h1 className="text-[32px] font-semibold tracking-[-0.04em] leading-none">{project.name}</h1>
                  <span className="mono text-[15px] text-muted">${project.ticker}</span>
                </div>
                <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12.5px] text-muted">
                  <span className="flex items-center gap-1 mono">
                    Mint {short(project.mint, 6, 6)} <CopyButton text={project.mint} label="Token address copied" />
                  </span>
                  {website && (
                    <a href={website.href} target="_blank" rel="noreferrer noopener" className="flex items-center gap-1 hover:text-fg">
                      <Globe className="size-3.5" /> {website.host}
                    </a>
                  )}
                  {socialLink && (
                    <a href={socialLink} target="_blank" rel="noreferrer noopener" className="flex items-center gap-1 hover:text-fg">
                      <XLogo className="size-3" /> @{project.x}
                    </a>
                  )}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => copy(pageUrl, "Public link copied")}>
                <LinkIcon className="size-3.5" /> Copy public link
              </Button>
              <Button size="sm" onClick={() => copy(vault.address, "Vault address copied")}>
                <Copy className="size-3.5" /> Copy wallet address
              </Button>
              <Button size="sm" variant="dark" onClick={() => window.open(`https://x.com/intent/post?text=${encodeURIComponent(shareText)}&url=${encodeURIComponent(pageUrl)}`, "_blank", "noopener,noreferrer")}>
                <XLogo className="size-3.5" /> Share on X
              </Button>
            </div>
          </motion.div>
          <div className="relative mt-6 flex gap-2.5 rounded-[14px] border border-warn/25 bg-warn-soft px-4 py-2.5 text-[12.5px] text-fg-2">
            <TriangleExclamationPoint className="size-4 text-warn shrink-0 mt-px" />
            <span>
              This page is generated from the feeOS <strong>demo environment</strong>. All balances, transactions and signatures are simulated and are <strong>not verified mainnet activity</strong>.
            </span>
          </div>
        </section>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            { k: "Total revenue received", v: data.totalRevenue, sub: usd(data.totalRevenue * SOL_PRICE, 0) },
            { k: "Total distributed", v: data.totalDistributed, sub: `${data.executions.toLocaleString()} executions` },
            { k: "Current vault balance", v: vault.balance, sub: short(vault.address, 5, 5) },
            { k: "Active commitments", v: data.commitments.filter((c) => commitmentRemaining(c).active).length, sub: "Publicly locked rules", int: true },
          ].map((s) => (
            <div key={s.k} className="card p-5">
              <div className="text-[12.5px] text-muted font-medium">{s.k}</div>
              <div className="mt-2 flex items-baseline gap-1.5">
                <AnimatedNumber value={s.v} decimals={s.int ? 0 : 2} className="text-[26px] font-semibold tracking-[-0.035em]" />
                {!s.int && <span className="text-[13px] text-muted">SOL</span>}
              </div>
              <div className="mono text-[12px] text-faint mt-1">{s.sub}</div>
            </div>
          ))}
        </div>

        <Card className="mt-4">
          <CardHeader
            title="Revenue flow"
            subtitle={
              <span className="flex items-center gap-2">
                {wf?.name} · v{wf?.version}
                <Badge tone={wf?.status === "active" ? "pos" : "neutral"} dot>
                  {wf?.status === "active" ? "Active" : "Draft"}
                </Badge>
              </span>
            }
          />
          <div className="px-5 pt-6 pb-6">
            {outputs.length ? <DistributionFlow outputs={outputs} vaultLabel={`${project.name} Vault`} vaultSub={`${fmt(vault.balance)} SOL`} /> : <div className="text-[13px] text-muted text-center py-8">No allocation rules published yet.</div>}
          </div>
        </Card>

        <div className="grid grid-cols-1 lg:grid-cols-[1.25fr_1fr] gap-4 mt-4">
          <Card>
            <CardHeader title="Cumulative revenue" subtitle="Creator revenue received since launch" />
            <div className="h-[240px] px-2 pt-3 pb-2">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={series} margin={{ top: 8, right: 16, left: 4, bottom: 0 }}>
                  <defs>
                    <linearGradient id="pubFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#ff571a" stopOpacity={0.2} />
                      <stop offset="100%" stopColor="#ff571a" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
                  <XAxis dataKey="t" tickFormatter={(t: number) => new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" })} axisLine={false} tickLine={false} tick={{ fill: "var(--faint)", fontSize: 11.5 }} minTickGap={40} />
                  <YAxis axisLine={false} tickLine={false} width={44} tick={{ fill: "var(--faint)", fontSize: 11.5 }} />
                  <RTooltip
                    cursor={{ stroke: "var(--orange)", strokeDasharray: "3 3" }}
                    content={({ active, payload }) =>
                      active && payload?.length ? (
                        <div className="glass rounded-[12px] shadow-md px-3 py-2 bg-surface/90">
                          <div className="text-[11.5px] text-muted">{dateFmt((payload[0].payload as { t: number }).t)}</div>
                          <div className="mono text-[13.5px] font-semibold">{fmt(Number(payload[0].value))} SOL</div>
                        </div>
                      ) : null
                    }
                  />
                  <Area type="monotone" dataKey="v" stroke="#ff571a" strokeWidth={2} fill="url(#pubFill)" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </Card>
          <Card>
            <CardHeader title="Allocation rules & commitments" subtitle="What the vault is configured to do" />
            <div className="px-5 py-4 space-y-2.5">
              {(split?.data.outputs ?? []).map((o) => {
                const c = data.commitments.find((x) => x.recipientId === o.recipientId && commitmentRemaining(x).active);
                const r = c ? commitmentRemaining(c) : null;
                return (
                  <div key={o.id} className="rounded-[14px] border border-line p-3">
                    <div className="flex items-center gap-3">
                      <span className={c ? "size-8 rounded-[10px] bg-orange-soft text-orange flex items-center justify-center" : "size-8 rounded-[10px] bg-sunken text-muted flex items-center justify-center"}>{c ? <Lock className="size-3.5" /> : <LockOpen className="size-3.5" />}</span>
                      <div className="flex-1 min-w-0">
                        <div className="text-[13px] font-medium">{o.label}</div>
                        <div className="text-[11.5px] text-muted">{c ? `Committed for ${c.durationDays} days · ${r!.remainingDays} days remaining` : "Editable by the project"}</div>
                      </div>
                      <span className="mono text-[15px] font-semibold">{o.pct}%</span>
                    </div>
                    {c && r && (
                      <div className="mt-2.5 h-1 rounded-full bg-sunken overflow-hidden">
                        <div className="h-full bg-orange rounded-full" style={{ width: `${(1 - r.remainingDays / c.durationDays) * 100}%` }} />
                      </div>
                    )}
                  </div>
                );
              })}
              <p className="text-[11.5px] text-faint flex gap-1.5 pt-1">
                <ShieldCheck className="size-3.5 shrink-0 mt-px" /> Commitments apply only to revenue received by {vault.name}.
              </p>
            </div>
          </Card>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[1.25fr_1fr] gap-4 mt-4">
          <Card className="overflow-hidden">
            <CardHeader
              title="History"
              subtitle="Latest onchain activity (simulated)"
              action={
                <Segmented
                  layoutId="pubtab"
                  value={tab}
                  onChange={setTab}
                  options={[
                    { value: "distributions", label: "Distributions" },
                    { value: "revenue", label: "Revenue" },
                  ]}
                />
              }
              className="pb-3"
            />
            <div className="border-t border-line divide-y divide-line">
              {(tab === "distributions" ? distTx : revTx).map((t) => (
                <button key={t.id} onClick={() => setTx(t)} className="w-full flex items-center gap-3 px-5 py-2.5 text-left hover:bg-hover/60 transition-colors">
                  <TxIcon type={t.type} />
                  <div className="flex-1 min-w-0">
                    <div className="text-[13px] font-medium truncate">{t.label}</div>
                    <div className="text-[11.5px] text-muted truncate">
                      {t.counterparty} · {timeAgo(t.time)}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className={t.amount > 0 ? "mono text-[13px] font-medium text-pos" : "mono text-[13px] font-medium"}>
                      {fmt(t.amount, 2, { sign: true })} {t.token}
                    </div>
                    <div className="mono text-[11px] text-faint">{usd(Math.abs(toUsd(t.amount, t.token)))}</div>
                  </div>
                  <span className="hidden sm:block">
                    <StatusBadge status={t.status} />
                  </span>
                </button>
              ))}
              {(tab === "distributions" ? distTx : revTx).length === 0 && <div className="text-[13px] text-muted text-center py-10">No activity yet.</div>}
            </div>
          </Card>
          <Card>
            <CardHeader title="Configuration changes" subtitle="Every published change is recorded" />
            <div className="px-5 py-4">
              <ol className="relative border-l border-line ml-3 space-y-5">
                {data.history.slice(0, 7).map((h) => (
                  <li key={h.id} className="pl-5 relative">
                    <span className="absolute -left-[13px] top-0 size-6 rounded-full bg-surface border border-line flex items-center justify-center text-muted [&>svg]:size-3">
                      {h.kind === "publish" ? <Rocket /> : h.kind === "commitment" ? <Lock /> : h.kind === "vault" ? <VaultIcon /> : h.kind === "automation" ? <Workflow /> : <UserRound />}
                    </span>
                    <div className="text-[13px] font-medium">{h.title}</div>
                    <div className="text-[12px] text-muted mt-0.5">{h.detail}</div>
                    <div className="flex items-center gap-1 text-[11.5px] text-faint mt-1 mono">
                      {dateFmt(h.time)} · {short(h.signature, 4, 4)}
                      <CopyButton text={h.signature} label="Signature copied" />
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          </Card>
        </div>

        <footer className="mt-12 flex flex-wrap items-center justify-between gap-3 text-[12.5px] text-muted">
          <span className="flex items-center gap-2">
            <LogoMark size={18} /> Powered by feeOS — Program your revenue.
          </span>
          <span>Updated {timeAgo(Math.max(...data.transactions.map((t) => t.time), Date.now() - DAY))}</span>
        </footer>
      </main>
      <TxDrawer tx={tx} onClose={() => setTx(null)} data={data} />
    </div>
  );
}
