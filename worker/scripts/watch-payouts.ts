import { databasePool } from "../src/api/database-config.ts";
import { PostgresFeeLedger } from "../src/db/ledger.ts";
import { PostgresPayoutAttempts } from "../src/db/payout-attempts.ts";
import {
  createPayoutSweep,
  watchPayouts,
} from "../src/operations/payout-watch.ts";
import { createPayoutDelivery } from "../src/payouts/delivery.ts";
import { connectToSolanaMainnet } from "../src/solana/connection.ts";

async function start() {
  const {
    DATABASE_URL: databaseUrl,
    FEEOS_DATABASE_CA: ca,
    FEEOS_SOLANA_RPC_URL: primaryUrl,
    FEEOS_SOLANA_ARCHIVE_RPC_URL: secondaryUrl,
    FEEOS_ENABLE_PAYOUT_SEND: send,
    FEEOS_PAYOUT_LIMITS: limits,
    FEEOS_FIRST_PARTY_MINT: firstPartyMint,
  } = process.env;
  if (!databaseUrl || !primaryUrl || !secondaryUrl)
    throw new Error(
      "Payout watcher requires PostgreSQL and two Solana mainnet RPC providers",
    );

  const pool = databasePool(
    databaseUrl,
    ca,
    !!process.env.DYNO || process.env.NODE_ENV === "production",
  );
  const stop = new AbortController();
  const shutdown = () => stop.abort();
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
  try {
    pool.on("error", () =>
      console.error("An idle payout database connection was lost"),
    );
    const { rows } = await pool.query<{ ready: boolean }>(
      "SELECT to_regclass('feeos_payout_attempts') IS NOT NULL AS ready",
    );
    if (!rows[0]?.ready)
      throw new Error(
        "Run the feeOS release migrations before enabling the payout watcher",
      );
    const [primary, secondary] = await Promise.all([
      connectToSolanaMainnet(primaryUrl),
      connectToSolanaMainnet(secondaryUrl),
    ]);
    const ledger = new PostgresFeeLedger(pool);
    const attempts = new PostgresPayoutAttempts(pool);
    const delivery = await createPayoutDelivery({
      attempts,
      ledger,
      primary,
      secondary,
    });
    const sweep = createPayoutSweep({
      attempts,
      ledger,
      delivery,
      limits,
      firstPartyMint,
      allowSending: send === "1",
      onError: (payoutId) =>
        console.error(`Could not reconcile payout ${payoutId}`),
    });
    console.log(
      send === "1"
        ? "Payout watcher started with capped sending"
        : "Payout watcher started in receipt-only mode",
    );
    await watchPayouts(sweep, stop.signal, () =>
      console.error("Could not read the signed payout queue"),
    );
  } finally {
    process.off("SIGTERM", shutdown);
    process.off("SIGINT", shutdown);
    await pool.end();
  }
}

try {
  await start();
} catch {
  console.error(
    "Could not start payout watcher. Check its database schema and RPC configuration.",
  );
  process.exitCode = 1;
}
