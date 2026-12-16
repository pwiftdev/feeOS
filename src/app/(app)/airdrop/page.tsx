"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  CircleCheck,
  CircleStop,
  Coins,
  ExternalLink,
  Fuel,
  Gift,
  Info,
  Layers,
  PenLine,
  RefreshCw,
  Send,
  TriangleAlert,
  Users,
  Wallet,
} from "lucide-react";
import { useSession } from "@/components/session/Session";
import { AnimatedNumber, Badge, Button, Card, CardHeader, Field, Input, PageHeader, Skeleton } from "@/components/ui";
import {
  BATCHES_PER_PROMPT,
  MAX_RECIPIENTS,
  parseRecipients,
  tokenAmount,
  type Airdrop,
  type AirdropBatchState,
  type AirdropInput,
  type AirdropQuote,
} from "@/lib/airdrop";
import { ApiError, errorMessage, LAMPORTS, sol, solscanTx, type Api } from "@/lib/api";
import { cn, short } from "@/lib/format";

const CONFIRM_TIMEOUT_MS = 25_000;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

function Metric({ icon, label, value, decimals = 0, unit, foot, accent }: { icon: ReactNode; label: string; value: number; decimals?: number; unit?: string; foot: ReactNode; accent?: boolean }) {
  return (
    <div className="card p-5 relative overflow-hidden hover:shadow-sm transition-shadow">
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

function Glow({ className }: { className?: string }) {
  return <div className={cn("absolute size-[380px] rounded-full pointer-events-none", className)} style={{ background: "radial-gradient(closest-side, rgba(255,122,26,0.14), rgba(255,122,26,0) 70%)" }} />;
}

function prompts(batches: number) {
  return Math.ceil(batches / BATCHES_PER_PROMPT);
}

function Row({ label, hint, value, strong }: { label: ReactNode; hint?: ReactNode; value: ReactNode; strong?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2.5">
      <div className="min-w-0">
        <div className={cn("text-[13px]", strong ? "font-semibold text-fg" : "text-fg-2")}>{label}</div>
        {hint && <div className="text-[12px] text-muted mt-0.5">{hint}</div>}
      </div>
      <div className={cn("mono text-[13px] shrink-0 text-right", strong && "font-semibold")}>{value}</div>
    </div>
  );
}

function CostBreakdown({ quote, showBalance = true }: { quote: AirdropQuote; showBalance?: boolean }) {
  const batches = quote.batches.length;
  const accounts = quote.batches.reduce((sum, batch) => sum + batch.newAccounts, 0);
  const signatureFees = quote.transactionFee - quote.priorityFee;
  const total = quote.transactionFee + quote.accountRent;
  const needed = total + quote.reserveLamports;
  const lacking = needed > quote.availableLamports;
  return (
    <div>
      <div className="grid grid-cols-2 gap-2 mb-3">
        <div className="rounded-[12px] border border-line bg-surface-2 px-3 py-2.5">
          <div className="text-[11.5px] text-muted">Signatures</div>
          <div className="text-[18px] font-semibold tracking-[-0.02em]">{batches}</div>
          <div className="text-[11.5px] text-muted">one per batch transaction</div>
        </div>
        <div className="rounded-[12px] border border-line bg-surface-2 px-3 py-2.5">
          <div className="text-[11.5px] text-muted">Wallet prompts</div>
          <div className="text-[18px] font-semibold tracking-[-0.02em]">{prompts(batches)}</div>
          <div className="text-[11.5px] text-muted">up to {BATCHES_PER_PROMPT} batches each</div>
        </div>
      </div>
      <div className="divide-y divide-line">
        <Row label="Network fees" hint={`${batches} × 0.000005 SOL base fee`} value={sol(signatureFees, 9)} />
        <Row
          label="Priority fees"
          hint={`${quote.priorityMicroLamports.toLocaleString("en-US")} µlamports per compute unit, from the recent median`}
          value={sol(quote.priorityFee, 9)}
        />
        <Row
          label={`Rent for ${accounts} new token account${accounts === 1 ? "" : "s"}`}
          hint="Deposited into each recipient's new token account, which they own. It is not a fee to feeOS."
          value={sol(quote.accountRent, 9)}
        />
        <Row label="Total paid by your wallet" value={sol(total, 9)} strong />
        {showBalance && (
          <>
            <Row label="Kept in your wallet" hint="So your wallet stays rent-exempt after paying" value={sol(quote.reserveLamports, 9)} />
            <Row
              label="Your SOL balance"
              hint={lacking ? `Add at least ${sol(needed - quote.availableLamports, 9)} to continue` : "Enough to cover this airdrop"}
              value={<span className={lacking ? "text-neg" : "text-pos"}>{sol(quote.availableLamports, 6)}</span>}
            />
          </>
        )}
      </div>
    </div>
  );
}

const STATE: Record<AirdropBatchState, { label: string; tone: "neutral" | "orange" | "info" | "pos" }> = {
  ready: { label: "Waiting", tone: "neutral" },
  pending: { label: "Sending", tone: "orange" },
  confirmed: { label: "Confirmed", tone: "info" },
  finalized: { label: "Finalized", tone: "pos" },
};

function BatchList({ airdrop }: { airdrop: Airdrop }) {
  let start = 0;
  const ranges = airdrop.batches.map((batch) => {
    const range = [start + 1, start + batch.recipients] as const;
    start += batch.recipients;
    return range;
  });
  const misses = (index: number) => airdrop.receipts.filter((r) => r.index === index && r.status !== "finalized");
  return (
    <div className="max-h-[420px] overflow-y-auto divide-y divide-line border-t border-line">
      {airdrop.batches.map((batch) => {
        const meta = STATE[batch.state];
        const retried = misses(batch.index);
        return (
          <div key={batch.index} className="flex items-center gap-3 px-5 py-2.5 text-[13px]">
            <span className="mono text-muted w-8 shrink-0">#{batch.index + 1}</span>
            <span className="flex-1 min-w-0 text-fg-2">
              Wallets {ranges[batch.index][0]}–{ranges[batch.index][1]}
              {retried.length > 0 && (
                <span className="ml-2 text-[12px] text-warn">
                  {retried.map((r) => (r.status === "dropped" ? "expired" : "failed")).join(", ")} before · nothing sent
                </span>
              )}
            </span>
            {batch.signature && (
              <a href={solscanTx(batch.signature)} target="_blank" rel="noreferrer" className="hidden sm:inline-flex items-center gap-1 mono text-[12px] text-muted hover:text-fg">
                {short(batch.signature, 4, 4)} <ExternalLink className="size-3" />
              </a>
            )}
            <Badge tone={meta.tone} dot>{meta.label}</Badge>
          </div>
        );
      })}
    </div>
  );
}

function RecipientNotes({ parsed, over }: { parsed: ReturnType<typeof parseRecipients>; over: boolean }) {
  const notes: ReactNode[] = [];
  if (parsed.duplicates) notes.push(`${parsed.duplicates} duplicate${parsed.duplicates === 1 ? "" : "s"} removed`);
  if (parsed.headers) notes.push("header row skipped");
  if (parsed.amountColumn) notes.push("extra CSV columns ignored: every wallet gets the amount above");
  if (parsed.ownWallet) notes.push("your own wallet removed");
  return (
    <div className="mt-2 space-y-1.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]">
        <span className={cn("mono font-medium", over ? "text-neg" : parsed.addresses.length ? "text-fg" : "text-muted")}>
          {parsed.addresses.length} / {MAX_RECIPIENTS} wallets
        </span>
        {notes.map((note, i) => (
          <span key={i} className="text-muted">· {note}</span>
        ))}
      </div>
      {over && <p className="text-[12px] text-neg">Remove {parsed.addresses.length - MAX_RECIPIENTS} wallets: one airdrop sends to at most {MAX_RECIPIENTS}.</p>}
      {parsed.invalid.length > 0 && (
        <div className="rounded-[10px] border border-neg/20 bg-neg-soft px-3 py-2 text-[12px] text-neg">
          <div className="font-medium">
            {parsed.invalid.length} entr{parsed.invalid.length === 1 ? "y is" : "ies are"} not a Solana address
          </div>
          <ul className="mt-1 space-y-0.5">
            {parsed.invalid.slice(0, 5).map(({ line, value }, i) => (
              <li key={i} className="mono break-all">
                Line {line}: {value.length > 60 ? `${value.slice(0, 60)}…` : value}
              </li>
            ))}
            {parsed.invalid.length > 5 && <li>…and {parsed.invalid.length - 5} more</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

function AirdropForm({ api, sign, wallet }: { api: Api; sign: (transactions: string[]) => Promise<string[]>; wallet: string }) {
  const { flow } = useSession();
  const [mint, setMint] = useState("");
  const [amount, setAmount] = useState("");
  const [recipients, setRecipients] = useState("");
  const [preview, setPreview] = useState<{ input: AirdropInput; quote: AirdropQuote } | null>(null);
  const [airdrop, setAirdrop] = useState<Airdrop | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState("");
  const [error, setError] = useState("");
  const working = useRef(false);
  const parsed = useMemo(() => parseRecipients(recipients, wallet), [recipients, wallet]);
  const over = parsed.addresses.length > MAX_RECIPIENTS;

  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      const data = await api.latestAirdrop(signal);
      setAirdrop(data.airdrop);
      return data.airdrop;
    },
    [api],
  );

  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal)
      .catch((cause) => {
        if (!controller.signal.aborted) setError(errorMessage(cause));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [refresh]);

  const inFlight = airdrop?.batches.some((b) => b.state === "pending" || b.state === "confirmed") ?? false;
  useEffect(() => {
    if (busy || !inFlight) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void refresh(controller.signal).catch((cause) => {
        if (!controller.signal.aborted) setError(errorMessage(cause));
      });
    }, 3_000);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [airdrop, busy, inFlight, refresh]);

  async function act(action: () => Promise<void>, refreshOnError = false) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (cause) {
      setError(errorMessage(cause));
      if (refreshOnError) await refresh().catch(() => undefined);
    } finally {
      working.current = false;
      setBusy(false);
      setPhase("");
    }
  }

  function estimate() {
    const input = { mint: mint.trim(), amount: amount.trim(), recipients: parsed.addresses };
    void act(async () => {
      setPreview(null);
      setPreview({ input, quote: await api.quoteAirdrop(input) });
    });
  }

  // Waits until Solana confirms a batch before sending the next one; finalization is tracked by the server.
  async function waitForConfirmation(id: string, index: number) {
    const deadline = Date.now() + CONFIRM_TIMEOUT_MS;
    let latest: Airdrop | null = null;
    while (Date.now() < deadline) {
      await sleep(1_200);
      latest = await refresh();
      const state = latest?.id === id ? latest.batches[index]?.state : null;
      if (state !== "pending") return latest;
    }
    return latest;
  }

  // Signs up to ten batches per wallet prompt, then sends them one at a time.
  async function send(start: Airdrop) {
    const { id } = start;
    const count = start.batches.length;
    let current: Airdrop | null = start;
    for (let round = 0; round < prompts(count) + 3; round++) {
      if (!current || current.id !== id || current.status !== "active" || !current.batches.some((b) => b.state === "ready")) return;
      setPhase("Preparing batches…");
      const { transactions } = await api.prepareAirdropBatches(id, 0);
      setPhase(`Approve ${transactions.length} batch${transactions.length === 1 ? "" : "es"} in your wallet…`);
      const signed = await sign(transactions.map((t) => t.transaction));
      let expired = false;
      for (const [i, { index }] of transactions.entries()) {
        setPhase(`Sending batch ${index + 1} of ${count}…`);
        try {
          current = await api.submitAirdropBatch(id, index, signed[i]);
        } catch (cause) {
          // The remaining signatures timed out; they were never sent, so sign a fresh set.
          if (cause instanceof ApiError && cause.code === "airdrop_blockhash_expired") {
            expired = true;
            break;
          }
          throw cause;
        }
        setAirdrop(current);
        setPhase(`Waiting for batch ${index + 1} to confirm…`);
        current = (await waitForConfirmation(id, index)) ?? current;
      }
      if (!expired) current = await refresh();
    }
  }

  const active = airdrop?.status === "active" ? airdrop : null;
  const totalCost = preview ? preview.quote.transactionFee + preview.quote.accountRent : 0;
  const affordable = preview ? totalCost + preview.quote.reserveLamports <= preview.quote.availableLamports : false;

  if (loading) return <Skeleton className="h-72 w-full" />;

  return (
    <div className="space-y-4">
      {airdrop && <Progress airdrop={airdrop} />}

      {active && (
        <Card className="overflow-hidden">
          <CardHeader
            title="Send the remaining batches"
            subtitle={`Your wallet signs up to ${BATCHES_PER_PROMPT} batches per prompt. feeOS sends each one, waits for Solana to confirm it, then sends the next.`}
            className="pb-4"
          />
          <div className="px-5 pb-5 space-y-3">
            {active.receipts.some((r) => r.status !== "finalized") && (
              <p className="flex gap-2 text-[12.5px] text-warn">
                <TriangleAlert className="size-4 shrink-0" />
                <span>
                  {active.receipts.filter((r) => r.status === "dropped").length > 0 &&
                    "A batch expired before Solana included it, so its wallets were not paid. "}
                  {active.receipts.filter((r) => r.status === "failed").length > 0 &&
                    "A batch failed on Solana: it transferred no tokens but may have used its network fee. "}
                  Those batches are ready to sign again.
                </span>
              </p>
            )}
            {inFlight && !busy && (
              <p className="text-[12.5px] text-muted">Waiting for Solana to confirm the batches already sent. Nothing is sent twice.</p>
            )}
            <div className="flex flex-wrap gap-2">
              {active.batches.some((b) => b.state === "ready") && (
                <Button variant="primary" loading={busy} disabled={busy} onClick={() => void act(() => send(active), true)}>
                  <PenLine className="size-4" />
                  {active.batches.some((b) => b.state !== "ready") ? "Continue sending" : "Sign and send"}
                </Button>
              )}
              <Button disabled={busy} onClick={() => void act(async () => void (await refresh()))}>
                <RefreshCw className="size-4" /> Refresh
              </Button>
              {inFlight && (
                <Button variant="ghost" disabled={busy} onClick={() => void act(async () => setAirdrop(await api.rebroadcastAirdrop(active.id)), true)}>
                  <Send className="size-4" /> Resend signed batches
                </Button>
              )}
              {!inFlight && (
                <Button variant="danger" disabled={busy} onClick={() => void act(async () => setAirdrop(await api.stopAirdrop(active.id)), true)}>
                  <CircleStop className="size-4" /> Stop remaining batches
                </Button>
              )}
            </div>
            {phase && <p role="status" className="text-[12.5px] text-muted">{phase}</p>}
          </div>
        </Card>
      )}

      {!active && (
        <div className="grid gap-4 xl:grid-cols-5">
          <Card className="xl:col-span-3 relative overflow-hidden">
            <Glow className="-top-40 -right-40" />
            <CardHeader
              className="relative"
              title={airdrop ? "Start a new airdrop" : "One-time token airdrop"}
              subtitle="Send the same token amount to each wallet. Your connected wallet supplies the tokens and pays the SOL costs."
            />
            <form
              className="relative space-y-4 px-5 pt-4 pb-5"
              onSubmit={(event) => {
                event.preventDefault();
                estimate();
              }}
            >
              <div className="grid gap-4 sm:grid-cols-[1fr_200px]">
                <Field label="Token mint">
                  <Input
                    mono
                    required
                    maxLength={44}
                    placeholder="Mint address"
                    value={mint}
                    disabled={busy}
                    onChange={(event) => {
                      setMint(event.target.value);
                      setPreview(null);
                    }}
                  />
                  {flow && mint !== flow.mint && !busy && (
                    <button
                      type="button"
                      className="press mt-2 inline-flex h-7 items-center gap-1.5 rounded-full border border-line px-3 text-[12px] hover:bg-hover"
                      onClick={() => {
                        setMint(flow.mint);
                        setPreview(null);
                      }}
                    >
                      Use {flow.symbol ? `$${flow.symbol}` : flow.name || "your coin"}
                    </button>
                  )}
                </Field>
                <Field label="Tokens per wallet">
                  <Input
                    required
                    inputMode="decimal"
                    maxLength={80}
                    placeholder="1000"
                    value={amount}
                    disabled={busy}
                    onChange={(event) => {
                      setAmount(event.target.value);
                      setPreview(null);
                    }}
                  />
                </Field>
              </div>
              <div>
                <span className="block text-[12.5px] font-medium text-fg-2 mb-1.5">Recipient wallets</span>
                <textarea
                  required
                  aria-label="Recipient wallets"
                  value={recipients}
                  maxLength={60_000}
                  disabled={busy}
                  onChange={(event) => {
                    setRecipients(event.target.value);
                    setPreview(null);
                  }}
                  rows={9}
                  className="mono block w-full resize-y rounded-[11px] border border-line hover:border-line-strong bg-surface px-3 py-2 text-[12.5px] outline-none transition-colors focus:border-orange/60 focus:ring-[3px] focus:ring-orange/10"
                  placeholder={"One address per line, or separated by commas or spaces.\nCSV rows like address,amount work too: only the first column is used."}
                />
                <RecipientNotes parsed={parsed} over={over} />
              </div>
              <Button type="submit" variant={preview ? "secondary" : "primary"} loading={busy && !preview} disabled={busy || over || parsed.invalid.length > 0 || !parsed.addresses.length}>
                <Coins className="size-4" /> {preview ? "Estimate again" : "Estimate cost"}
              </Button>
            </form>
          </Card>

          <Card className="xl:col-span-2">
            <CardHeader title="Cost breakdown" subtitle={preview ? "Estimated from current Solana data" : "What your wallet pays"} />
            <div className="px-5 pt-3 pb-5">
              {preview ? (
                <>
                  <div className="mb-3 flex items-baseline gap-2">
                    <AnimatedNumber value={totalCost / LAMPORTS} decimals={6} className="text-[30px] leading-none font-semibold tracking-[-0.04em]" />
                    <span className="text-[14px] text-muted font-medium">SOL</span>
                  </div>
                  <p className="mb-3 text-[12.5px] text-muted">
                    {preview.input.recipients.length} wallets × {preview.quote.amount} ={" "}
                    <span className="mono text-fg-2">{tokenAmount(preview.quote.totalBaseUnits, preview.quote.decimals)}</span> tokens
                  </p>
                  <CostBreakdown quote={preview.quote} />
                  <details className="mt-3 text-[12.5px]">
                    <summary className="cursor-pointer text-muted hover:text-fg">Review {preview.input.recipients.length} recipients</summary>
                    <ol className="mono mt-2 max-h-48 overflow-auto text-[11.5px] text-fg-2 list-decimal pl-8">
                      {preview.input.recipients.map((address) => (
                        <li key={address} className="break-all py-0.5">{address}</li>
                      ))}
                    </ol>
                  </details>
                  <Button
                    variant="primary"
                    size="lg"
                    className="mt-4 w-full justify-center"
                    loading={busy}
                    disabled={busy || !affordable}
                    onClick={() =>
                      void act(async () => {
                        const created = await api.createAirdrop(preview.input, totalCost);
                        setAirdrop(created);
                        setPreview(null);
                        await send(created);
                      }, true)
                    }
                  >
                    <Gift className="size-4" /> Start airdrop
                  </Button>
                  {phase && <p role="status" className="mt-2 text-[12.5px] text-muted">{phase}</p>}
                </>
              ) : (
                <ul className="space-y-3 text-[13px] text-fg-2">
                  <li className="flex gap-2.5"><Fuel className="size-4 shrink-0 text-muted mt-0.5" /> A 0.000005 SOL network fee plus a small priority fee per batch of about nine wallets.</li>
                  <li className="flex gap-2.5"><Wallet className="size-4 shrink-0 text-muted mt-0.5" /> A one-time rent deposit (under 0.001 SOL at today&apos;s rate, priced live in your estimate) for each wallet without a token account yet. It goes into that wallet&apos;s new account.</li>
                  <li className="flex gap-2.5"><PenLine className="size-4 shrink-0 text-muted mt-0.5" /> One wallet prompt signs up to {BATCHES_PER_PROMPT} batches, so 500 wallets need about six prompts.</li>
                  <li className="flex gap-2.5"><Info className="size-4 shrink-0 text-muted mt-0.5" /> feeOS never holds your tokens or keys. It builds the transactions and your wallet signs them.</li>
                </ul>
              )}
            </div>
          </Card>
        </div>
      )}

      {error && (
        <p role="alert" className="text-[13px] text-neg">
          {error}
        </p>
      )}
    </div>
  );
}

function Progress({ airdrop }: { airdrop: Airdrop }) {
  const { quote } = airdrop;
  const total = quote.batches.reduce((sum, batch) => sum + batch.recipients.length, 0);
  const finalized = airdrop.batches.filter((b) => b.state === "finalized");
  const confirmed = airdrop.batches.filter((b) => b.state === "confirmed");
  const paid = finalized.reduce((sum, b) => sum + b.recipients, 0);
  const landing = confirmed.reduce((sum, b) => sum + b.recipients, 0);
  const perWallet = Number(tokenAmount(quote.amountBaseUnits, quote.decimals));
  const status =
    airdrop.status === "completed"
      ? { label: "Complete", tone: "pos" as const }
      : airdrop.status === "stopped"
        ? { label: "Stopped", tone: "neutral" as const }
        : { label: "In progress", tone: "orange" as const };
  return (
    <>
      <div className="card relative overflow-hidden">
        <Glow className="-top-24 -right-24" />
        <div className="relative flex flex-wrap items-start justify-between gap-5 px-6 pt-5 pb-5">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[13px] text-muted font-medium">
              Wallets paid
              <Badge tone={status.tone} dot>{status.label}</Badge>
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <AnimatedNumber value={paid} decimals={0} className="text-[44px] leading-none font-semibold tracking-[-0.045em]" />
              <span className="text-[18px] font-medium text-muted tracking-[-0.02em]">/ {total}</span>
            </div>
            <p className="mt-2.5 mono text-[12px] text-muted break-all">{quote.mint}</p>
          </div>
        </div>
        <div className="relative px-6 pb-5">
          <div className="flex h-2.5 rounded-full overflow-hidden bg-sunken">
            <span className="bg-orange transition-[width] duration-700" style={{ width: `${total ? (paid / total) * 100 : 0}%` }} />
            <span className="bg-orange/40 transition-[width] duration-700" style={{ width: `${total ? (landing / total) * 100 : 0}%` }} />
          </div>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted">
            <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full bg-orange" /> Finalized</span>
            <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full bg-orange/40" /> Confirmed, finalizing</span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <Metric accent icon={<Users />} label="Wallets paid" value={paid} foot={`${total - paid} still to go`} />
        <Metric icon={<Coins />} label="Tokens delivered" value={paid * perWallet} decimals={Math.min(quote.decimals, 2)} foot={`${quote.amount} per wallet`} />
        <Metric icon={<Layers />} label="Batches finalized" value={finalized.length} foot={`of ${airdrop.batches.length} · ${prompts(airdrop.batches.length)} wallet prompts planned`} />
        <Metric icon={<Fuel />} label="Estimated SOL cost" value={(quote.transactionFee + quote.accountRent) / LAMPORTS} decimals={4} unit="SOL" foot="Fees plus recipients' account rent" />
      </div>

      <div className="grid gap-4 xl:grid-cols-5">
        <Card className="xl:col-span-3 overflow-hidden">
          <CardHeader
            title="Batches"
            subtitle="Each batch is one transaction. Links open on Solscan."
            action={<span className="inline-flex items-center gap-1.5 text-[12.5px] text-muted"><CircleCheck className="size-3.5 text-pos" />{finalized.length}/{airdrop.batches.length}</span>}
            className="pb-3"
          />
          <BatchList airdrop={airdrop} />
        </Card>
        <Card className="xl:col-span-2">
          <CardHeader title="Cost breakdown" subtitle="As estimated when this airdrop started" />
          <div className="px-5 pt-3 pb-5">
            <CostBreakdown quote={quote} showBalance={false} />
          </div>
        </Card>
      </div>
    </>
  );
}

export default function AirdropPage() {
  const { api, session, sign, loading, openConnect } = useSession();
  return (
    <>
      <PageHeader title="Airdrop" subtitle="Send an SPL token to up to 500 Solana wallets in one run. You sign; feeOS never holds your tokens." />
      {api && session ? (
        <AirdropForm api={api} sign={sign} wallet={session.wallet} key={session.wallet} />
      ) : loading ? (
        <Skeleton className="h-72 w-full" />
      ) : (
        <Card className="relative overflow-hidden p-10 text-center">
          <Glow className="-top-24 left-1/2 -translate-x-1/2" />
          <div className="relative mx-auto glass-orange size-12 rounded-[14px] flex items-center justify-center text-white [&>svg]:size-5 [&>svg]:relative [&>svg]:z-[1]">
            <Gift />
          </div>
          <h2 className="relative mt-5 text-[22px] font-semibold tracking-[-0.03em]">Connect to airdrop your token</h2>
          <p className="relative mt-2 text-[14px] text-muted max-w-md mx-auto">Paste up to 500 wallets, choose an amount, and see the exact SOL cost before you sign.</p>
          <Button variant="primary" size="lg" className="relative mt-6" onClick={openConnect} disabled={!api}>
            <Wallet className="size-4" /> Connect wallet
          </Button>
        </Card>
      )}
    </>
  );
}
