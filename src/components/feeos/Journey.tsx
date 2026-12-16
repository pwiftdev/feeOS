"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  ArrowRight,
  CircleDollarSign,
  Compass,
  Flame,
  Gift,
  Droplets,
  Play,
  Repeat2,
  Rocket,
  ShieldCheck,
  Users,
  Wallet,
  Workflow,
} from "lucide-react";
import { DistributionFlow, type FlowOutput } from "@/components/DistributionFlow";
import { useSession } from "@/components/session/Session";
import { Badge, Button, Card, Input } from "@/components/ui";
import { sol, type CoinInfo } from "@/lib/api";
import { cn } from "@/lib/format";
import { ADDRESS, BLOCKERS, extractMint } from "./useFlowDraft";
import { CircleAlert, CircleCheck, LoaderCircle } from "lucide-react";

const STEPS = [
  { icon: <Wallet />, title: "Pick your coin", body: "Paste your Pump.fun coin. feeOS checks on-chain that your wallet created it." },
  { icon: <Workflow />, title: "Design the flow", body: "Drag in wallets, buyback & burn, USDC, liquidity or holder rewards." },
  { icon: <Play />, title: "Simulate", body: "Watch your real claimable fees move through the split. Nothing is signed." },
  { icon: <Rocket />, title: "Run it once", body: "Claim and route for real, in transactions your own wallet signs." },
  { icon: <Repeat2 />, title: "Automate", body: "Deploy your flow permanently and the worker runs every step whenever fees build up." },
];

const TOOLS = [
  { href: "/flow", icon: <Workflow />, title: "Flow Studio", body: "Design where every SOL of creator fees goes, on a visual canvas." },
  { href: "/automation", icon: <Repeat2 />, title: "Automation", body: "Hand a proven flow to the feeOS worker. It claims and pays on its own." },
  { href: "/airdrop", icon: <Gift />, title: "Airdrop", body: "Send any SPL token to up to 500 wallets, with the exact cost upfront." },
  { href: "/explorer", icon: <Compass />, title: "Explorer", body: "See every coin routing its fees with feeOS and its on-chain runs." },
];

// Illustration only: labelled as an example wherever it is shown.
const EXAMPLE: FlowOutput[] = [
  { id: "burn", label: "Buy back & burn", pct: 20, amount: 0, token: "SOL", verified: false, icon: <Flame />, sub: "Buys the coin, burns it" },
  { id: "usdc", label: "Treasury in USDC", pct: 20, amount: 0, token: "SOL", verified: false, icon: <CircleDollarSign />, sub: "Swapped through Jupiter" },
  { id: "lp", label: "Add liquidity", pct: 40, amount: 0, token: "SOL", verified: false, icon: <Droplets />, sub: "Deepens the PumpSwap pool" },
  { id: "holders", label: "Holder rewards", pct: 20, amount: 0, token: "SOL", verified: false, icon: <Users />, sub: "Paid to top holders" },
];

export function Journey() {
  const { session, openConnect, api } = useSession();
  const router = useRouter();
  const [mint, setMint] = useState("");
  const parsed = extractMint(mint);
  const valid = ADDRESS.test(parsed);

  const start = () => router.push(valid ? `/flow?mint=${encodeURIComponent(parsed)}` : "/flow");

  // Check the pasted coin right away, so a creator knows it works before opening the Studio.
  const [check, setCheck] = useState<{ mint: string; info: CoinInfo | null; error: boolean } | null>(null);
  useEffect(() => {
    if (!api || !session || !valid) {
      setCheck(null);
      return;
    }
    const controller = new AbortController();
    const t = window.setTimeout(() => {
      api
        .coin(parsed, controller.signal)
        .then((info) => setCheck({ mint: parsed, info, error: false }))
        .catch(() => !controller.signal.aborted && setCheck({ mint: parsed, info: null, error: true }));
    }, 300);
    return () => {
      controller.abort();
      window.clearTimeout(t);
    };
  }, [api, session, valid, parsed]);
  const checking = valid && check?.mint !== parsed;
  const info = check?.mint === parsed ? check.info : null;

  return (
    <div className="space-y-5">
      <Card className="relative overflow-hidden">
        <div
          className="pointer-events-none absolute -right-40 -top-40 size-[560px] rounded-full"
          style={{ background: "radial-gradient(closest-side, rgba(255,122,26,0.16), rgba(255,122,26,0) 70%)" }}
        />
        <div className="relative grid gap-8 p-6 sm:p-9 lg:grid-cols-[1.05fr_1fr] lg:items-center">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-[11.5px] font-medium text-muted">
              <ShieldCheck className="size-3.5 text-pos" /> Live on Solana mainnet · non-custodial runs
            </span>
            <h1 className="mt-4 text-[34px] font-semibold leading-[1.08] tracking-[-0.035em] sm:text-[40px]">
              Put your creator fees
              <br />
              <span className="text-orange">on autopilot.</span>
            </h1>
            <p className="mt-3 max-w-[460px] text-[14.5px] leading-6 text-muted">
              Design a flow once. feeOS claims your Pump.fun creator fees and routes them to wallets, buybacks, USDC,
              liquidity or your holders. Run it yourself, or deploy it and let it run forever.
            </p>
            {session ? (
              <form
                className="mt-6 flex max-w-[480px] flex-col gap-2 sm:flex-row"
                onSubmit={(e) => {
                  e.preventDefault();
                  start();
                }}
              >
                <Input
                  mono
                  value={mint}
                  onChange={(e) => setMint(e.target.value)}
                  placeholder="Coin address or pump.fun link"
                  aria-label="Your coin's mint address"
                  className="flex-1"
                />
                <Button type="submit" variant="primary" size="lg" disabled={!!info?.blocker}>
                  {valid ? "Design its flow" : "Open Flow Studio"} <ArrowRight className="size-4" />
                </Button>
              </form>
            ) : (
              <div className="mt-6 flex flex-wrap gap-2.5">
                <Button variant="primary" size="lg" onClick={openConnect} disabled={!api}>
                  <Wallet className="size-4" /> Connect wallet
                </Button>
                <Link href="/explorer">
                  <Button size="lg">See live flows <ArrowRight className="size-4" /></Button>
                </Link>
              </div>
            )}
            {!api && <p className="mt-3 text-[12.5px] text-neg">The feeOS API is not configured for this deployment.</p>}
            {session && !mint && (
              <p className="mt-2 text-[12.5px] text-muted">Open your coin on pump.fun and copy the link, or paste its contract address.</p>
            )}
            {session && mint && !valid && <p className="mt-2 text-[12.5px] text-muted">That doesn&apos;t look like a Solana address yet.</p>}
            {session && checking && (
              <p className="mt-2.5 flex items-center gap-1.5 text-[12.5px] text-muted"><LoaderCircle className="size-3.5 animate-spin" /> Checking your coin on-chain…</p>
            )}
            {session && !checking && check?.error && (
              <p className="mt-2.5 text-[12.5px] text-muted">Couldn&apos;t check this coin right now. You can still open it in Flow Studio.</p>
            )}
            {session && !checking && info && (
              <div className={cn("mt-3 max-w-[480px] rounded-[14px] border p-3", info.blocker ? "border-neg/30 bg-neg/5" : "border-pos/25 bg-pos-soft/40")}>
                <div className="flex items-center gap-2 text-[13.5px] font-semibold">
                  {info.blocker ? <CircleAlert className="size-4 text-neg" /> : <CircleCheck className="size-4 text-pos" />}
                  {info.coin.name || "Your coin"} {info.coin.symbol && <span className="mono text-[12px] font-normal text-muted">${info.coin.symbol}</span>}
                  <span className="flex-1" />
                  <Badge tone={info.coin.graduated ? "pos" : "orange"} dot>{info.coin.graduated ? "PumpSwap" : "Bonding curve"}</Badge>
                </div>
                <p className={cn("mt-1 text-[12.5px]", info.blocker ? "text-neg" : "text-muted")}>
                  {info.blocker
                    ? BLOCKERS[info.blocker]
                    : `Your wallet created this coin. ${info.claimableLamports ? `${sol(info.claimableLamports)} is waiting to be claimed.` : ""} Ready to design its flow.`}
                </p>
              </div>
            )}
          </div>
          <div className="relative rounded-[18px] border border-line bg-bg/60 p-3 sm:p-4">
            <div className="mb-1 flex items-center justify-between px-1">
              <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-faint">Example flow</span>
              <span className="text-[11px] text-faint">Illustration</span>
            </div>
            <DistributionFlow outputs={EXAMPLE} vaultLabel="Creator fees" vaultSub="Your coin" compact />
          </div>
        </div>
      </Card>

      <Card className="p-6 sm:p-7">
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="text-[16px] font-semibold tracking-[-0.01em]">How it works</h2>
          <span className="text-[12.5px] text-muted">About five minutes, start to finish</span>
        </div>
        <ol className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-5">
          {STEPS.map((s, i) => (
            <li key={s.title} className={cn("relative rounded-[14px] transition-colors", session && i === 0 && "-m-2 bg-orange-soft/60 p-2 ring-1 ring-orange/15")}>
              <div className="flex items-center gap-2.5">
                <span className="glass-orange flex size-9 items-center justify-center rounded-[11px] text-white [&>svg]:relative [&>svg]:z-[1] [&>svg]:size-4">{s.icon}</span>
                <span className="mono text-[12px] text-faint">0{i + 1}</span>
                {i < STEPS.length - 1 && <span className="hidden h-px flex-1 bg-line-strong lg:block" />}
              </div>
              <div className="mt-3 text-[14px] font-semibold">{s.title}</div>
              <p className="mt-1 text-[12.5px] leading-5 text-muted">{s.body}</p>
            </li>
          ))}
        </ol>
      </Card>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {TOOLS.map((t) => (
          <Link
            key={t.href}
            href={t.href}
            className={cn("press group rounded-[18px] border border-line bg-surface p-5 transition-colors hover:border-orange/40")}
          >
            <span className="flex size-9 items-center justify-center rounded-[11px] bg-orange-soft text-orange [&>svg]:size-4">{t.icon}</span>
            <div className="mt-3 flex items-center gap-1.5 text-[14px] font-semibold">
              {t.title}
              <ArrowRight className="size-3.5 -translate-x-1 opacity-0 transition-all group-hover:translate-x-0 group-hover:opacity-100" />
            </div>
            <p className="mt-1 text-[12.5px] leading-5 text-muted">{t.body}</p>
          </Link>
        ))}
      </div>
    </div>
  );
}
