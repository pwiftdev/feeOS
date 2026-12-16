import { setTimeout as sleep } from "node:timers/promises";
import { databasePool } from "../api/database-config.ts";
import { connectToSolanaMainnet } from "../solana/connection.ts";
import { createAutomationChain, priorityMicroLamports } from "./engine-solana.ts";
import { automationStore } from "./store.ts";
import { logAutomation, runAutomationTick } from "./tick.ts";
import { automationWallets } from "./wallet.ts";

async function start(signal: AbortSignal) {
  const {
    DATABASE_URL: database,
    FEEOS_DATABASE_CA: ca,
    FEEOS_SOLANA_RPC_URL: primaryRpc,
    FEEOS_SOLANA_ARCHIVE_RPC_URL: archivalRpc,
    FEEOS_AUTOMATION_WALLET_KEY: key,
    FEEOS_ENABLE_AUTOMATION_SEND: send,
    FEEOS_AUTOMATION_PRIORITY_MICROLAMPORTS: priority,
  } = process.env;
  if (!database || !primaryRpc || !archivalRpc || !key)
    throw new Error("Automation needs PostgreSQL, two Solana RPCs and the automation wallet key");

  // Sending needs both the environment flag and the database kill switch (feeos_automation_control).
  const environmentAllowsSending = send === "1";
  const microLamports = priorityMicroLamports(priority);
  const wallets = automationWallets(key);
  const [primary, archival] = await Promise.all([
    connectToSolanaMainnet(primaryRpc),
    connectToSolanaMainnet(archivalRpc),
  ]);
  const pool = databasePool(database, ca, !!process.env.DYNO || process.env.NODE_ENV === "production");
  const store = automationStore(pool);
  pool.on("error", (error) => logAutomation("error", "database_connection_lost", { error }));
  const chain = await createAutomationChain(primary, archival, async (job) => {
    const row = await store.load(job.mint);
    const spendable = job.phase === "refund" ? row?.state === "cancelled" : row?.state === "active";
    if (!row || !spendable || row.owner !== job.owner || row.projectWallet !== job.projectWallet)
      throw new Error("Automation wallet changed");
    return wallets.load(row.mint, row.projectWallet, row.encryptedKey, row.keyVersion);
  }, { priorityMicroLamports: microLamports });
  logAutomation("info", "worker_started", { sendingEnv: environmentAllowsSending, priorityMicroLamports: microLamports });
  let heartbeat = 0;
  try {
    while (!signal.aborted) {
      try {
        const sendingAllowed = environmentAllowsSending && !signal.aborted && await store.sendingEnabled();
        if (sendingAllowed && Date.now() >= heartbeat) {
          await Promise.all([primary.getSlot("finalized"), archival.getSlot("finalized")]);
          await store.heartbeat(wallets.fingerprint);
          heartbeat = Date.now() + 15_000;
        }
        const leased = await store.acquire();
        if (!leased) {
          await sleep(3_000, undefined, { signal });
          continue;
        }
        const { job, lease } = leased;
        try {
          const { result, delaySeconds } = await runAutomationTick(
            { store, chain, primary, archival, sendingAllowed, priorityMicroLamports: microLamports },
            leased,
          );
          if (result !== "idle" && result !== "reconciling")
            logAutomation(result === "failed" ? "warn" : "info", `attempt_${result}`, { mint: job.mint });
          await store.release(job.mint, lease, delaySeconds);
        } catch (error) {
          await store.release(job.mint, lease, 30, {
            error: true,
            note: "Waiting to retry the current operation.",
          }).catch(() => undefined);
          logAutomation("error", "tick_failed", { mint: job.mint, error, consecutiveErrors: job.consecutiveErrors + 1 });
        }
      } catch (error) {
        if (signal.aborted) break;
        logAutomation("error", "queue_unavailable", { error });
        await sleep(5_000, undefined, { signal }).catch(() => undefined);
      }
    }
  } finally {
    await pool.end();
  }
}

const stop = new AbortController();
process.once("SIGTERM", () => stop.abort());
process.once("SIGINT", () => stop.abort());

try {
  await start(stop.signal);
} catch (error) {
  if (!stop.signal.aborted) {
    console.error(error instanceof Error ? error.message : "Unable to start automation");
    process.exitCode = 1;
  }
}
