import Link from "next/link";
import { CircleDollarSign, Coins, Compass, Droplets, Flame, KeyRound, Play, ShieldCheck, Wallet, Workflow } from "lucide-react";
import { PageHeader } from "@/components/ui";

const SECTIONS: { id: string; icon: React.ReactNode; title: string; body: string[]; link?: { href: string; label: string } }[] = [
  {
    id: "what",
    icon: <Coins />,
    title: "What feeOS does",
    body: [
      "Pump.fun pays creators a share of trading fees on their coins. Those fees wait in a creator vault on Solana until the creator claims them. feeOS claims them for you and splits them in the same run, following a flow you design.",
      "Every run is a set of Solana transactions that your own wallet signs. feeOS builds them and sends them, but it never holds your SOL, never takes custody of your coin, and never asks for a seed phrase or private key. The exception is permanent automation, where fees pass through a project wallet whose key the feeOS server holds so the worker can route them without you. feeOS is not yet audited; read the Risk Disclosure before you use it.",
    ],
  },
  {
    id: "flow",
    icon: <Workflow />,
    title: "Designing a flow",
    body: [
      "Pick the coin your wallet created, then add up to 8 destinations, each with a percentage of every claim. Any share you leave unassigned stays in your wallet.",
      "Pump.fun keeps one creator vault per wallet, so a run claims fees from every coin that wallet created. One wallet routes one coin with feeOS.",
      "Shares are computed in whole lamports and rounded down; rounding dust stays with you. A share below its minimum (0.001 SOL for wallets and buybacks, 0.01 SOL for USDC swaps and liquidity) is skipped for that run and stays in your wallet.",
    ],
    link: { href: "/flow", label: "Design your flow" },
  },
  {
    id: "wallet",
    icon: <Wallet />,
    title: "Send to wallet",
    body: ["Pays SOL to any Solana wallet inside the claim transaction itself, so claim and payout land together or not at all."],
  },
  {
    id: "buyback",
    icon: <Flame />,
    title: "Buy back & burn",
    body: [
      "Buys your coin with the share, on the Pump.fun bonding curve before graduation and in the PumpSwap pool after, then burns exactly the amount bought in the same transaction. A 3% price tolerance is included in the share, so the buy never spends more than the share.",
      "Tokens you already held are never touched; only the bought amount is burned.",
    ],
  },
  {
    id: "usdc",
    icon: <CircleDollarSign />,
    title: "Swap to USDC",
    body: [
      "Swaps the share to USDC through Jupiter's routing and delivers it straight to the wallet you choose, such as a treasury. The swap has a guaranteed minimum output (1% tolerance) or it reverts and the SOL stays with you.",
    ],
  },
  {
    id: "liquidity",
    icon: <Droplets />,
    title: "Add liquidity",
    body: [
      "For coins that have graduated to PumpSwap: buys your coin with part of the share and deposits both sides into the coin's canonical PumpSwap pool. The LP tokens go to your wallet, so you keep control of the position. Before graduation this share stays in your wallet.",
    ],
  },
  {
    id: "run",
    icon: <Play />,
    title: "Running a flow",
    body: [
      "Press Run flow when at least 0.002 SOL of fees is waiting. feeOS reads your vault on Solana, builds the transactions and shows the exact split. You approve them all in one wallet prompt.",
      "The claim goes first. Each later step is sent only after the one before it confirms. If a step fails or expires, its SOL simply stays in your wallet, and you can finish the remaining steps later from Activity.",
      "Your wallet pays Solana network fees and any token-account rent, typically a few thousandths of a SOL per run.",
    ],
  },
  {
    id: "safety",
    icon: <ShieldCheck />,
    title: "What feeOS checks for you",
    body: [
      "The coin must be a standard Pump.fun coin that pays SOL creator fees straight to your wallet. Coins using Pump.fun fee sharing, cashback, holder rewards or non-SOL pairs are refused with an explanation.",
      "Before sending, the server checks that what your wallet signed is byte-for-byte the transaction it prepared. The site checks that your wallet did not alter it either.",
    ],
  },
  {
    id: "signin",
    icon: <KeyRound />,
    title: "Signing in",
    body: [
      "Connecting your wallet asks you to sign a free sign-in message (Sign In With Solana). It is not a transaction and costs nothing. Your session lasts until you sign out or it expires.",
    ],
  },
  {
    id: "explorer",
    icon: <Compass />,
    title: "Public explorer",
    body: ["Every flow and its runs are public, so your community can see where creator fees go and verify each transaction on Solscan."],
    link: { href: "/explorer", label: "Open the explorer" },
  },
];

export default function DocsPage() {
  return (
    <div className="max-w-[820px]">
      <PageHeader title="How it works" subtitle="What feeOS does with your creator fees, step by step." />
      <div className="space-y-4">
        {SECTIONS.map((s) => (
          <section key={s.id} id={s.id} className="card p-5 sm:p-6 scroll-mt-24">
            <div className="flex items-center gap-2.5">
              <span className="icon-glass size-8 rounded-[10px] flex items-center justify-center text-fg-2 [&>svg]:size-4">{s.icon}</span>
              <h2 className="text-[16px] font-semibold tracking-[-0.01em]">{s.title}</h2>
            </div>
            <div className="mt-3 space-y-2.5">
              {s.body.map((p) => (
                <p key={p} className="text-[13.5px] leading-6 text-fg-2">{p}</p>
              ))}
            </div>
            {s.link && (
              <Link href={s.link.href} className="mt-3 inline-block text-[13px] font-medium text-orange hover:underline">
                {s.link.label} →
              </Link>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}
