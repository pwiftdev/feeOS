import type { Metadata } from "next";
import Link from "next/link";
import { PilotWorkspace } from "@/components/pilot/PilotWorkspace";
import { Badge, Card, LogoMark } from "@/components/ui";
import { pilotApiOrigin } from "@/lib/pilot-origin";

export const metadata: Metadata = {
  title: "Creator fee pilot",
  robots: { index: false, follow: false },
};

export default function PilotPage() {
  const origin = pilotApiOrigin();
  return (
    <div className="min-h-screen bg-bg text-fg">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-5 py-3.5">
          <Link
            href="/"
            className="flex items-center gap-2 font-semibold"
            aria-label="feeOS home"
          >
            <LogoMark size={30} /> feeOS
          </Link>
          <Link
            href="/app"
            className="rounded-lg px-2.5 py-1.5 text-sm text-muted hover:bg-hover hover:text-fg focus-visible:outline-2 focus-visible:outline-orange"
          >
            Open demo
          </Link>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-5 pt-9 pb-16 sm:pt-12">
        <Badge tone="orange" dot>
          Limited pilot
        </Badge>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">
          Creator fee pilot
        </h1>
        {origin ? (
          <>
            <p className="mt-2 max-w-xl text-sm leading-6 text-muted">
              Apply with the wallet that controls your Pump.fun coin. This pilot
              supports project review, drafts, and payout previews.
            </p>
            <PilotWorkspace origin={origin} />
          </>
        ) : (
          <Card className="mt-7 max-w-lg p-5">
            <h2 className="font-semibold">Pilot unavailable</h2>
            <p className="mt-1 text-sm leading-6 text-muted">
              Wallet sign-in is currently unavailable. Explore feeOS with
              simulated data in the demo.
            </p>
            <Link
              href="/app"
              className="mt-4 inline-flex rounded-xl bg-fg px-4 py-2 text-sm font-medium text-bg hover:opacity-90 focus-visible:outline-2 focus-visible:outline-orange"
            >
              Explore demo
            </Link>
          </Card>
        )}
      </main>
    </div>
  );
}
