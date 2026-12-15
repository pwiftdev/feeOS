import assert from "node:assert/strict";
import { test } from "node:test";
import { Keypair } from "@solana/web3.js";
import type { PayoutReservation } from "../src/db/ledger.ts";
import { createPayoutSweep } from "../src/operations/payout-watch.ts";

const address = () => Keypair.generate().publicKey.toBase58();

test("payout watcher only enables sending for signed queue items inside their current mint cap", async () => {
  const funded = address();
  const over = address();
  const uncapped = address();
  const firstParty = address();
  const items = [funded, over, uncapped, firstParty].map((mint, index) => ({
    mint,
    sequence: String(index + 1),
    payoutId: String(index + 1),
  }));
  const pages: (string | null)[] = [];
  const observed: [string, boolean | undefined][] = [];
  const errors: string[] = [];
  const amounts: Record<string, string> = {
    [funded]: "10",
    [over]: "11",
    [uncapped]: "1",
    [firstParty]: "1",
  };
  const makeCap = () => ({ minimumBaseUnits: "1", maximumBaseUnits: "10" });
  const sweep = createPayoutSweep({
    attempts: {
      async listSigned(afterSequence) {
        pages.push(afterSequence);
        return afterSequence ? [] : items;
      },
    },
    ledger: {
      async getPayout(mint) {
        return {
          amountBaseUnits: amounts[mint],
          settledAt: null,
        } as PayoutReservation;
      },
    },
    delivery: {
      async reconcile(input) {
        observed.push([input.mint, input.broadcast]);
        if (input.mint === over) throw new Error("RPC failed");
        return null;
      },
    },
    allowSending: true,
    firstPartyMint: firstParty,
    limits: JSON.stringify({
      [funded]: makeCap(),
      [over]: makeCap(),
      [firstParty]: makeCap(),
    }),
    onError: (id) => errors.push(id),
  });
  const stop = new AbortController();
  await sweep(stop.signal);
  await sweep(stop.signal);
  await sweep(stop.signal);
  assert.deepEqual(pages, [null, "4", null]);
  assert.deepEqual(observed, [
    [funded, true],
    [over, false],
    [uncapped, false],
    [firstParty, false],
    [funded, true],
    [over, false],
    [uncapped, false],
    [firstParty, false],
  ]);
  assert.deepEqual(errors, ["2", "2"]);
});
