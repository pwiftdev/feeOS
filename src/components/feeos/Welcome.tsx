"use client";

import Link from "next/link";
import { ArrowRight, Coins, Play, Wallet, Workflow } from "lucide-react";
import { Button, Card, PageHeader } from "@/components/ui";
import { useSession } from "@/components/session/Session";

export function Welcome() {
  const { openConnect, api } = useSession();
  const steps = [
    { icon: <Coins />, title: "Pick your coin", body: "Paste your Pump.fun coin. feeOS checks on-chain that your wallet created it." },
    { icon: <Workflow />, title: "Design the split", body: "Send shares to wallets, buy back and burn, swap to USDC or deepen liquidity." },
    { icon: <Play />, title: "Run it", body: "feeOS claims your creator fees and executes the split in transactions you sign." },
  ];
  return (
    <div>
      <PageHeader
        title="Route your Pump.fun creator fees"
        subtitle="Claim the fees your coin earned and split them in one go, signed by your own wallet. feeOS never holds your funds."
      />
      <Card className="p-6 sm:p-8">
        <div className="grid gap-5 sm:grid-cols-3">
          {steps.map((s, i) => (
            <div key={s.title}>
              <div className="flex items-center gap-2.5">
                <span className="glass-orange size-9 rounded-[11px] flex items-center justify-center text-white [&>svg]:size-4 [&>svg]:relative [&>svg]:z-[1]">{s.icon}</span>
                <span className="mono text-[12px] text-faint">0{i + 1}</span>
              </div>
              <div className="mt-3 text-[15px] font-semibold">{s.title}</div>
              <p className="mt-1 text-[13px] leading-5 text-muted">{s.body}</p>
            </div>
          ))}
        </div>
        <div className="mt-7 flex flex-wrap gap-2.5">
          <Button variant="primary" size="lg" onClick={openConnect} disabled={!api}>
            <Wallet className="size-4" /> Connect wallet
          </Button>
          <Link href="/explorer">
            <Button size="lg">See live flows <ArrowRight className="size-4" /></Button>
          </Link>
        </div>
        {!api && <p className="mt-3 text-[12.5px] text-neg">The feeOS API is not configured for this deployment.</p>}
      </Card>
    </div>
  );
}

