import { setTimeout as delay } from "node:timers/promises";
import type { PostgresPayoutAttempts } from "../db/payout-attempts.ts";
import type { PostgresFeeLedger } from "../db/ledger.ts";
import type { createPayoutDelivery } from "../payouts/delivery.ts";
import { readPayoutLimit } from "./policy.ts";

type Delivery = Awaited<ReturnType<typeof createPayoutDelivery>>;

interface WatchOptions {
  attempts: Pick<PostgresPayoutAttempts, "listSigned">;
  ledger: Pick<PostgresFeeLedger, "getPayout">;
  delivery: Pick<Delivery, "reconcile">;
  allowSending: boolean;
  limits: string | undefined;
  firstPartyMint?: string;
  onError: (payoutId: string) => void;
}

export function createPayoutSweep({
  attempts,
  ledger,
  delivery,
  allowSending,
  limits,
  firstPartyMint,
  onError,
}: WatchOptions) {
  let cursor: string | null = null;
  return async (signal: AbortSignal) => {
    const items = await attempts.listSigned(cursor, 10);
    if (!items.length) cursor = null;
    for (const { mint, payoutId, sequence } of items) {
      if (signal.aborted) return;
      cursor = sequence;
      try {
        let broadcast = false;
        if (allowSending && mint !== firstPartyMint) {
          const payout = await ledger.getPayout(mint, payoutId);
          if (payout && !payout.settledAt) {
            try {
              const { maximumBaseUnits } = readPayoutLimit(limits, mint);
              broadcast =
                BigInt(payout.amountBaseUnits) <= BigInt(maximumBaseUnits);
            } catch {
              // An absent or invalid cap leaves receipt reconciliation enabled.
            }
          }
        }
        await delivery.reconcile({ mint, payoutId, broadcast });
      } catch {
        onError(payoutId);
      }
    }
  };
}

export async function watchPayouts(
  sweep: ReturnType<typeof createPayoutSweep>,
  signal: AbortSignal,
  onError: () => void,
) {
  while (!signal.aborted) {
    try {
      await sweep(signal);
    } catch {
      onError();
    }
    await delay(3_000, undefined, { signal }).catch((error: unknown) => {
      if (!signal.aborted) throw error;
    });
  }
}
