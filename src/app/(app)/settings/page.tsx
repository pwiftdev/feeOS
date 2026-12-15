"use client";

import { LogOut, Moon, Sun } from "lucide-react";
import { Button, Card, PageHeader, Segmented, Switch } from "@/components/ui";
import { useApp } from "@/store/useApp";
import { useSession } from "@/components/session/Session";
import { toast } from "@/store/useToast";
import { short } from "@/lib/format";

function Row({ title, desc, children }: { title: string; desc?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 border-b border-line last:border-0">
      <div className="min-w-0 max-w-md">
        <div className="text-[13.5px] font-medium">{title}</div>
        {desc && <div className="text-[12.5px] text-muted mt-0.5">{desc}</div>}
      </div>
      {children}
    </div>
  );
}

export default function SettingsPage() {
  const prefs = useApp();
  const { session, wallet, signOut, openConnect } = useSession();
  return (
    <div className="max-w-[760px]">
      <PageHeader title="Settings" subtitle="Your wallet session and display preferences." />
      <h2 className="text-[12px] font-semibold uppercase tracking-[0.08em] text-faint mb-2.5">Wallet</h2>
      <Card className="mb-6">
        {session ? (
          <Row title={wallet ? `${wallet.name} · ${short(session.wallet, 6, 6)}` : short(session.wallet, 6, 6)} desc="Signed in with Sign In With Solana. Signing out ends this session on feeOS; it does not affect your wallet.">
            <Button variant="danger" onClick={() => void signOut().then(() => toast.info("Signed out"))}>
              <LogOut className="size-4" /> Sign out
            </Button>
          </Row>
        ) : (
          <Row title="Not signed in" desc="Connect the wallet that created your Pump.fun coin.">
            <Button variant="primary" onClick={openConnect}>Connect wallet</Button>
          </Row>
        )}
      </Card>
      <h2 className="text-[12px] font-semibold uppercase tracking-[0.08em] text-faint mb-2.5">Display</h2>
      <Card>
        <Row title="Theme">
          <Segmented
            value={prefs.theme}
            onChange={(v) => prefs.setTheme(v)}
            layoutId="theme"
            options={[
              { value: "light", label: <span className="inline-flex items-center gap-1.5"><Sun className="size-3.5" /> Light</span> },
              { value: "dark", label: <span className="inline-flex items-center gap-1.5"><Moon className="size-3.5" /> Dark</span> },
            ]}
          />
        </Row>
        <Row title="Reduce motion" desc="Turns off animated flows and transitions.">
          <Switch checked={prefs.reduceMotion} onChange={prefs.setReduceMotion} label="Reduce motion" />
        </Row>
      </Card>
    </div>
  );
}
