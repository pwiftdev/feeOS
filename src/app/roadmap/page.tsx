import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, Check } from "lucide-react";
import { LogoMark } from "@/components/ui";
import { Footer } from "@/components/landing/Closing";
import { cn } from "@/lib/format";

export const metadata: Metadata = {
  title: "Roadmap",
  description: "What feeOS has shipped, what we're building now, and what comes next. Built in public.",
};

type Status = "shipped" | "now" | "next" | "exploring";
const STATUS: Record<Status, { label: string; tone: string }> = {
  shipped: { label: "Shipped", tone: "bg-[#E6F4EC] text-[#1B7A47]" },
  now: { label: "Building now", tone: "bg-[#FFE8D9] text-[#B53408]" },
  next: { label: "Up next", tone: "bg-[#EDEBF7] text-[#4F43B5]" },
  exploring: { label: "Exploring", tone: "bg-[#EFEFEC] text-[#5f5f5c]" },
};

// Only things that exist are "shipped". Everything after that is a plan, not a promise.
const PHASES: { status: Status; title: string; blurb: string; items: { name: string; body: string }[] }[] = [
  {
    status: "shipped",
    title: "Live on Solana mainnet",
    blurb: "Working today. Every item can be checked on-chain.",
    items: [
      { name: "Fee router", body: "Claim Pump.fun creator fees and split them in one run your own wallet signs: wallet payouts, buyback and burn, USDC treasury and PumpSwap liquidity. Manual runs never touch your keys or hold your funds." },
      { name: "Flow Studio", body: "Design a split on a visual canvas, simulate it against your coin, and run it. Every saved change is a new version." },
      { name: "Public explorer", body: "Every coin's split, runs and transactions, each linked to Solscan, so a community can verify where fees went." },
      { name: "Holder rewards and airdrops", body: "Pay fees out to a coin's holders, or send a one-off airdrop to up to 500 wallets, in transactions you sign." },
      { name: "Permanent automation", body: "Deploy a flow once. A feeOS-managed project wallet receives your Pump fees, the split is locked, and the worker claims and routes every step by itself once enough fees build up." },
      { name: "$FEE runs on feeOS", body: "Our own coin routes its creator fees through the same automation. Its live totals are on the landing page and in the explorer." },
    ],
  },
  {
    status: "now",
    title: "Hardening what's live",
    blurb: "Making the automation boringly reliable before we widen it.",
    items: [
      { name: "Watching real deployments", body: "Reviewing each automated claim and payout on mainnet, fixing anything that retries, stalls or costs more than it should." },
      { name: "Complete automated history", body: "Automated runs now appear in Activity, Overview and the explorer. Next: burned-token totals and USDC amounts for automated cycles." },
      { name: "A security audit", body: "feeOS is not yet independently audited. Getting the code and the automation wallet design reviewed is a priority before it handles large amounts." },
      { name: "Sturdier RPC and infrastructure", body: "Dedicated, paid RPC capacity for reads and archive lookups, and capacity checks as more coins are deployed." },
      { name: "Clearer setup", body: "Making the two-step Pump fee setup and the permanent lock impossible to misread." },
    ],
  },
  {
    status: "next",
    title: "Up next",
    blurb: "Planned, not started. Order can change.",
    items: [
      { name: "Alerts", body: "Tell you when a project wallet is low on gas, a claim keeps failing, or a payout is stuck, instead of you finding it in a log." },
      { name: "Richer public pages", body: "Shareable per-coin pages and embeddable fee charts, built from the same on-chain data the explorer uses." },
      { name: "More split destinations", body: "More ways to route a share beyond today's wallet, USDC, buyback, liquidity and holder rewards." },
      { name: "Better docs and guides", body: "Step-by-step guides for creators, including how to verify a deployment yourself." },
    ],
  },
  {
    status: "exploring",
    title: "Exploring",
    blurb: "Ideas we're researching. No commitment, and no partnership is implied.",
    items: [
      { name: "More protocols", body: "Support for Bags, Meteora, Raydium, Squads and Streamflow. These are third-party protocols we may build against; none is live in feeOS today." },
      { name: "Multisig and vesting treasuries", body: "Letting a split pay into a multisig or a vesting stream instead of a single wallet." },
      { name: "More than one coin per creator", body: "Routing several coins from one wallet." },
      { name: "Open source", body: "Publishing parts of the worker so the routing logic can be audited directly." },
    ],
  },
];

export default function RoadmapPage() {
  return (
    <div className="landing bg-[#FAF9F6] text-[#090B0E]">
      <header className="mx-auto flex max-w-[1180px] items-center justify-between px-5 py-5 sm:px-8">
        <Link href="/" className="inline-flex items-center gap-2.5" aria-label="feeOS home">
          <LogoMark size={32} />
          <span className="text-[20px] font-semibold tracking-[-0.04em]">feeOS</span>
        </Link>
        <Link href="/app" className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#111] px-5 text-[14px] font-semibold text-white hover:bg-[#2a2a28]">
          Launch App <ArrowUpRight className="size-4" />
        </Link>
      </header>

      <main className="mx-auto max-w-[1180px] px-5 pb-28 pt-14 sm:px-8 sm:pt-20">
        <div className="mono text-[11.5px] tracking-[0.14em] text-[#D93A0A]">BUILD IN PUBLIC</div>
        <h1 className="mt-4 text-[clamp(48px,7vw,104px)] font-semibold leading-[0.95] tracking-[-0.055em]">feeOS roadmap.</h1>
        <p className="mt-6 max-w-[640px] text-[17px] leading-[1.65] text-[#4a4a48]">
          What is live, what we&apos;re building, and what comes after. Only things you can use today are marked shipped. The rest are plans, not promises, and the order can change. Last updated December 16, 2026.
        </p>

        <div className="mt-16 space-y-16">
          {PHASES.map((phase) => (
            <section key={phase.title} aria-labelledby={`p-${phase.status}`} className="grid gap-8 lg:grid-cols-12">
              <div className="lg:col-span-4">
                <span className={cn("inline-flex h-7 items-center rounded-full px-3 text-[12px] font-semibold", STATUS[phase.status].tone)}>{STATUS[phase.status].label}</span>
                <h2 id={`p-${phase.status}`} className="mt-4 text-[clamp(26px,2.6vw,36px)] font-semibold leading-[1.05] tracking-[-0.035em]">{phase.title}</h2>
                <p className="mt-3 text-[14.5px] leading-relaxed text-[#737373]">{phase.blurb}</p>
              </div>
              <ul className="divide-y divide-[#E3E2DD] border-y border-[#E3E2DD] lg:col-span-8">
                {phase.items.map((item) => (
                  <li key={item.name} className="flex gap-4 py-5">
                    <span className={cn("mt-1 flex size-5 shrink-0 items-center justify-center rounded-full", phase.status === "shipped" ? "bg-[#1B7A47] text-white" : "border border-dashed border-[#B5B5B0]")}>
                      {phase.status === "shipped" && <Check className="size-3" strokeWidth={3} />}
                    </span>
                    <div>
                      <h3 className="text-[17px] font-semibold tracking-[-0.015em]">{item.name}</h3>
                      <p className="mt-1 text-[15px] leading-[1.6] text-[#4a4a48]">{item.body}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>

        <div className="mt-20 rounded-[24px] border border-[#E8E8E5] bg-white p-8 sm:p-10">
          <h2 className="text-[26px] font-semibold tracking-[-0.03em]">Follow along</h2>
          <p className="mt-2 max-w-[560px] text-[15px] leading-relaxed text-[#4a4a48]">
            We post what ships on X. Want to see it work? The $FEE numbers on our own coin are public and verifiable.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <a href="https://x.com/use_feeOS" target="_blank" rel="noopener noreferrer" className="inline-flex h-11 items-center gap-1.5 rounded-full bg-[#111] px-6 text-[14.5px] font-semibold text-white hover:bg-[#2a2a28]">
              Follow on X <ArrowUpRight className="size-4" />
            </a>
            <Link href="/explorer" className="inline-flex h-11 items-center gap-1.5 rounded-full border border-[#DCDCD8] px-6 text-[14.5px] font-semibold hover:border-[#111]">
              Open the explorer
            </Link>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}
