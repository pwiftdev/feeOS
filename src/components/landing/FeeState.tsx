"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import { ArrowUpRight } from "lucide-react";
import { createApi, sol, type Run } from "@/lib/api";
import { apiOrigin } from "@/lib/api-origin";
import { runStats, type RunStats } from "@/components/feeos/stats";
import { dateFmt } from "@/lib/format";
import { FEE_CA } from "./ContractAddress";

const EASE = [0.22, 1, 0.36, 1] as const;

const WHAT: Record<string, string> = {
  buyback_burn: "Bought back and burned",
  usdc: "Swapped to USDC for the treasury",
  liquidity: "Added to liquidity",
  holder_rewards: "Paid to holders",
  wallet: "Paid to a wallet",
  keep: "Stayed with the creator",
};

type State = { stats: RunStats; runs: number; last: string | null } | "loading" | "error";

// Real numbers only: everything here is read from feeOS's public explorer, which lists each
// finalized claim and the transactions that spent it. If it can't be reached we say so.
export function FeeState() {
  const [state, setState] = useState<State>("loading");
  useEffect(() => {
    const origin = apiOrigin();
    if (!origin) return setState("error");
    const controller = new AbortController();
    createApi(origin)
      .explorerCoin(FEE_CA, controller.signal)
      .then(({ runs }: { runs: Run[] }) => {
        const done = runs.filter((run) => run.steps[0]?.status === "confirmed");
        setState({ stats: runStats(runs), runs: done.length, last: done[0]?.createdAt ?? null });
      })
      .catch(() => !controller.signal.aborted && setState("error"));
    return () => controller.abort();
  }, []);

  const ready = typeof state === "object" ? state : null;
  const total = ready ? Number(ready.stats.claimed) : 0;
  return (
    <section id="fee" data-nav="light" className="relative bg-[#FAF9F6] py-28 sm:py-36">
      <div className="mx-auto max-w-[1180px] px-5 sm:px-8">
        <motion.div initial={{ opacity: 0, y: 24 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ duration: 0.9, ease: EASE }} className="max-w-[720px]">
          <div className="mono text-[11.5px] tracking-[0.14em] text-[#D93A0A]">$FEE / LIVE STATE OF FEES</div>
          <h2 className="mt-4 text-[clamp(36px,4.8vw,68px)] font-semibold tracking-[-0.05em] leading-[0.98] text-[#090B0E]">
            Where $FEE&apos;s fees went.
          </h2>
          <p className="mt-5 text-[16px] leading-[1.65] text-[#4a4a48]">
            feeOS runs its own coin through feeOS. Every number below is read from finalized Solana transactions in the public explorer, and each one links to its transaction.
          </p>
        </motion.div>

        {state === "loading" && <div className="mt-12 h-56 animate-pulse rounded-[24px] bg-[#EFEEEA]" />}
        {state === "error" && (
          <p className="mt-12 rounded-[20px] border border-[#E3E2DD] bg-white p-6 text-[14.5px] text-[#4a4a48]">
            Live numbers could not be loaded right now. The full history is in the{" "}
            <Link className="underline" href={`/explorer/${FEE_CA}`}>public explorer</Link>.
          </p>
        )}
        {ready && (
          <div className="mt-12 grid gap-5 lg:grid-cols-12">
            <div className="rounded-[24px] border border-[#E8E8E5] bg-white p-7 lg:col-span-5">
              <div className="text-[12px] uppercase tracking-[0.1em] text-[#737373]">Creator fees claimed</div>
              <div className="mt-2 text-[clamp(40px,5vw,64px)] font-semibold tracking-[-0.04em] text-[#090B0E]">{(Number(ready.stats.claimed) / 1e9).toLocaleString("en-US", { maximumFractionDigits: 3 })} <span className="text-[0.45em] text-[#737373]">SOL</span></div>
              <dl className="mt-6 grid grid-cols-2 gap-4 text-[13.5px]">
                <div><dt className="text-[#737373]">Claims</dt><dd className="mt-0.5 text-[18px] font-semibold text-[#090B0E]">{ready.runs}</dd></div>
                <div><dt className="text-[#737373]">Transactions</dt><dd className="mt-0.5 text-[18px] font-semibold text-[#090B0E]">{ready.stats.transactions}</dd></div>
                <div className="col-span-2"><dt className="text-[#737373]">Last claim</dt><dd className="mt-0.5 font-medium text-[#090B0E]">{ready.last ? dateFmt(new Date(ready.last).getTime(), true) : "None yet"}</dd></div>
              </dl>
              <Link href={`/explorer/${FEE_CA}`} className="mt-7 inline-flex items-center gap-1.5 text-[14px] font-semibold text-[#D93A0A] hover:underline">
                Verify every transaction <ArrowUpRight className="size-4" />
              </Link>
            </div>
            <div className="rounded-[24px] border border-[#E8E8E5] bg-white p-7 lg:col-span-7">
              <div className="text-[12px] uppercase tracking-[0.1em] text-[#737373]">Where it went</div>
              {ready.stats.destinations.length === 0 ? (
                <p className="mt-4 text-[14.5px] text-[#4a4a48]">Nothing has been routed yet.</p>
              ) : (
                <ul className="mt-5 space-y-5">
                  {ready.stats.destinations.map((d) => {
                    const share = total ? (Number(d.lamports) / total) * 100 : 0;
                    return (
                      <li key={d.key}>
                        <div className="flex items-baseline justify-between gap-4">
                          <div className="min-w-0">
                            <div className="text-[15.5px] font-semibold text-[#090B0E]">{d.label}</div>
                            <div className="text-[12.5px] text-[#737373]">{WHAT[d.type]}</div>
                          </div>
                          <div className="shrink-0 text-right">
                            <div className="text-[15.5px] font-semibold tabular-nums text-[#090B0E]">{sol(d.lamports, 3)}</div>
                            <div className="text-[12.5px] tabular-nums text-[#737373]">{share.toFixed(0)}%</div>
                          </div>
                        </div>
                        <div className="mt-2 h-2 overflow-hidden rounded-full bg-[#F0EFEB]">
                          <div className="h-full rounded-full bg-[#FF571A]" style={{ width: `${share}%` }} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
              <p className="mt-6 text-[12px] leading-relaxed text-[#A3A3A0]">Amounts are the SOL value of each share at the time of its claim. Swaps and burns are priced on-chain at execution.</p>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
