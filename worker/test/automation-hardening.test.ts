import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test, type TestContext } from "node:test";
import { feeSharingConfigPda, getPumpProgram, PUMP_PROGRAM_ID } from "@pump-fun/pump-sdk";
import { NATIVE_MINT } from "@solana/spl-token";
import {
  type ConfirmedSignatureInfo,
  Connection,
  Keypair,
  PublicKey,
  TransactionInstruction,
  TransactionMessage,
  type VersionedTransactionResponse,
} from "@solana/web3.js";
import BN from "bn.js";
import { automationAdmin } from "../src/automation/admin.ts";
import { PAGE_SIZE, scanAutomationCredits, type ScanArchive } from "../src/automation/backfill.ts";
import { planAutomationPayout } from "../src/automation/engine-solana.ts";
import { automationStore, MAX_CONSECUTIVE_FAILURES } from "../src/automation/store.ts";
import { runMigrations } from "../src/db/migrate.ts";
import { createRouterService } from "../src/router/service.ts";
import { isolatedDatabase, skipDatabase as skip } from "./support/database.ts";

const address = () => Keypair.generate().publicKey.toBase58();
const FLOOR = 500;
const ACTIVATED = 900;

async function enrolled(t: TestContext, options: { activate?: boolean; legs?: { address: string; bps: number }[] } = {}) {
  const pool = await isolatedDatabase(t);
  await runMigrations(pool);
  const store = automationStore(pool);
  const owner = address();
  const mint = address();
  const projectWallet = address();
  const legs = (options.legs ?? [{ address: address(), bps: 10_000 }])
    .map((leg) => ({ type: "wallet" as const, label: "Leg", ...leg }));
  const trialRun = randomUUID();
  await pool.query("INSERT INTO feeos_flows (wallet, mint, legs) VALUES ($1, $2, $3)", [owner, mint, JSON.stringify(legs)]);
  await pool.query(
    `INSERT INTO feeos_runs (id, wallet, mint, flow_version, claim_lamports, allocations, steps, status, trial_simulated)
     VALUES ($1, $2, $3, 1, 0, '[]', '[]', 'completed', true)`,
    [trialRun, owner, mint],
  );
  const row = await store.register({
    mint, owner, projectWallet, encryptedKey: "ciphertext", keyVersion: 1, flowVersion: 1, trialRun, legs,
    minimumClaimLamports: 10_000_000, maximumPayoutLamports: 1_000_000_000,
    feeReserveLamports: 10_000_000, gasTargetLamports: 50_000_000, scanFloorSlot: FLOOR,
  });
  assert.ok(row);
  assert.equal(row.keyVersion, 1);
  if (options.activate !== false) await store.activate(owner, mint, ACTIVATED);
  return { pool, store, owner, mint, projectWallet, legs };
}

async function lease(store: ReturnType<typeof automationStore>) {
  const leased = await store.acquire();
  assert.ok(leased);
  return leased;
}

// --- Fake archival RPC ----------------------------------------------------------------------

const caller = Keypair.generate();

function pumpLogs(mint: PublicKey, wallet: PublicKey, distributed: number) {
  const event = getPumpProgram(new Connection("https://primary.example")).coder.types.encode(
    "distributeCreatorFeesEvent",
    {
      timestamp: new BN(0),
      mint,
      bondingCurve: Keypair.generate().publicKey,
      sharingConfig: feeSharingConfigPda(mint),
      admin: Keypair.generate().publicKey,
      shareholders: [{ address: wallet, shareBps: 10_000 }],
      distributed: new BN(distributed),
      quoteMint: NATIVE_MINT,
    },
  );
  const data = Buffer.concat([
    createHash("sha256").update("event:DistributeCreatorFeesEvent").digest().subarray(0, 8),
    event,
  ]);
  return [
    `Program ${PUMP_PROGRAM_ID} invoke [1]`,
    `Program data: ${data.toString("base64")}`,
    `Program ${PUMP_PROGRAM_ID} success`,
  ];
}

function archive(wallet: string, mint: string) {
  const walletKey = new PublicKey(wallet);
  const message = new TransactionMessage({
    payerKey: caller.publicKey,
    recentBlockhash: Keypair.generate().publicKey.toBase58(),
    instructions: [new TransactionInstruction({
      keys: [{ pubkey: walletKey, isSigner: false, isWritable: true }],
      programId: PUMP_PROGRAM_ID,
      data: Buffer.from([1]),
    })],
  }).compileToV0Message();
  // Newest first, like getSignaturesForAddress.
  const history: (ConfirmedSignatureInfo & { distributed?: number })[] = [];
  let next = 0;
  const calls = { pages: [] as { before?: string; until?: string }[], receipts: [] as number[] };
  const rpc: ScanArchive = {
    getFirstAvailableBlock: async () => 0,
    getSignaturesForAddress: (async (_address: PublicKey, options?: { limit?: number; before?: string; until?: string }) => {
      calls.pages.push({ before: options?.before, until: options?.until });
      const start = options?.before ? history.findIndex((item) => item.signature === options.before) + 1 : 0;
      const stop = options?.until ? history.findIndex((item) => item.signature === options.until) : history.length;
      return history.slice(start, Math.min(stop < 0 ? history.length : stop, start + (options?.limit ?? 1000)));
    }) as ScanArchive["getSignaturesForAddress"],
    getTransaction: (async (signature: string) => {
      const entry = history.find((item) => item.signature === signature);
      if (!entry) return null;
      calls.receipts.push(entry.slot);
      const amount = entry.distributed ?? 0;
      return {
        slot: entry.slot,
        transaction: { signatures: [signature], message },
        meta: {
          err: null, fee: 5_000,
          preBalances: [1_000_000_000, 50_000_000],
          // Spam adds a lamport; distributions add their amount.
          postBalances: [999_995_000, 50_000_000 + (amount || 1)],
          logMessages: amount ? pumpLogs(new PublicKey(mint), walletKey, amount) : [],
        },
      } as unknown as VersionedTransactionResponse;
    }) as ScanArchive["getTransaction"],
  };
  return {
    rpc,
    calls,
    // Appends newer signatures at the top of the history.
    push(slot: number, distributed?: number) {
      history.unshift({ signature: `sig-${next++}`, slot, err: null, memo: null, blockTime: null, distributed });
    },
  };
}

test("spam cannot freeze the scan: discovery resumes across ticks and credits arrive oldest first", { skip }, async (t) => {
  const { store, mint, projectWallet } = await enrolled(t);
  const chain = archive(projectWallet, mint);
  chain.push(FLOOR - 50); // Older than the enrollment: never inspected.
  chain.push(FLOOR + 10, 3_000_000); // A Pump distribution before activation is still credited.
  for (let i = 0; i < 1_200; i++) chain.push(ACTIVATED + 1 + i); // > 400 tiny transactions
  chain.push(ACTIVATED + 700, 7_000_000);
  for (let i = 0; i < 50; i++) chain.push(ACTIVATED + 1_300 + i);

  const { lease: token } = await lease(store);
  let renewals = 0;
  const renew = async () => {
    renewals++;
    await store.renew(mint, token);
  };
  let job = (await store.load(mint))!;
  const first = await scanAutomationCredits(chain.rpc, store, job, token, renew, { pages: 2, batch: 25 });
  assert.equal(first.current, false);
  assert.equal(first.discovered, PAGE_SIZE * 2);
  assert.equal(first.inspected, 25);
  job = (await store.load(mint))!;
  assert.ok(job.scanHead && job.scanBefore, "an unfinished window is persisted");
  assert.equal(job.scannedSignature, null);
  assert.ok(renewals >= 27, "the lease is renewed during long scans");
  // Oldest first within the batch.
  assert.deepEqual(chain.calls.receipts, [...chain.calls.receipts].sort((a, b) => a - b));

  let ticks = 1;
  let progress = first;
  while (!progress.current) {
    job = (await store.load(mint))!;
    progress = await scanAutomationCredits(chain.rpc, store, job, token, renew, { pages: 2, batch: 400 });
    assert.ok(++ticks < 20, "the scan converges");
  }
  job = (await store.load(mint))!;
  assert.equal(job.creditLamports, "10000000");
  assert.equal(job.scanHead, null);
  assert.ok(!chain.calls.receipts.includes(FLOOR - 50));

  // Only signatures newer than the cursor are read next time.
  chain.push(ACTIVATED + 2_000, 1_000_000);
  chain.calls.pages.length = 0;
  const latest = await scanAutomationCredits(chain.rpc, store, job, token, renew);
  assert.equal(chain.calls.pages[0].until, job.scannedSignature);
  assert.equal(latest.creditedLamports, 1_000_000n);
  assert.equal((await store.load(mint))!.creditLamports, "11000000");
});

test("an unreadable receipt is deferred without blocking the rest of the scan", { skip }, async (t) => {
  const { store, mint, projectWallet } = await enrolled(t);
  const chain = archive(projectWallet, mint);
  chain.push(FLOOR + 1, 2_000_000);
  chain.push(FLOOR + 2, 4_000_000);
  const getTransaction = chain.rpc.getTransaction;
  chain.rpc.getTransaction = (async (signature: string, options: never) =>
    signature === "sig-0" ? null : getTransaction(signature, options)) as ScanArchive["getTransaction"];
  const { lease: token } = await lease(store);
  const job = (await store.load(mint))!;
  const progress = await scanAutomationCredits(chain.rpc, store, job, token, () => store.renew(mint, token));
  assert.equal(progress.creditedLamports, 4_000_000n);
  assert.equal(progress.backlog, 1);
  assert.equal(progress.current, false);
});

test("dust never deadlocks: claims are allowed with dust credit and sub-rent legs carry forward", { skip }, async (t) => {
  const funded = address();
  const unfunded = address();
  const { pool, store, mint, projectWallet } = await enrolled(t, {
    legs: [{ address: funded, bps: 9_900 }, { address: unfunded, bps: 100 }],
  });
  await pool.query("UPDATE feeos_automations SET credit_lamports = 1000 WHERE mint = $1", [mint]);
  const { lease: token } = await lease(store);
  const journal = store.journal<{ phase: "claim" | "payout" | "refund"; allocatedLamports?: string; priorCarry?: Record<string, string>; nextCarry?: object }>(mint);
  // A tiny external credit no longer prevents the next claim.
  await journal.queue(token, { signature: "claim-1", wire: "w", lastValidBlockHeight: 10, operation: { phase: "claim" } });
  await journal.settle(token, "claim-1", { state: "finalized", effect: { lamports: "3000000" } });

  const job = { ...(await store.load(mint))!, phase: "payout" as const };
  const rent = 890_880n;
  // 1% of 3.001 SOL-lamports-scale credit is below rent for an account that does not exist yet.
  const plan = planAutomationPayout({
    job, balance: 60_000_000n, rent, fee: 5_600n, existing: new Set([funded]),
  });
  assert.equal(plan.allocatedLamports, "3001000");
  assert.deepEqual(plan.transfers, [{ address: funded, lamports: "2970990" }]);
  assert.deepEqual(plan.nextCarry, { [unfunded]: "30010" });
  await journal.queue(token, {
    signature: "payout-1", wire: "w", lastValidBlockHeight: 10,
    operation: { phase: "payout", allocatedLamports: plan.allocatedLamports, priorCarry: plan.priorCarry, nextCarry: plan.nextCarry },
  });
  await journal.settle(token, "payout-1", { state: "finalized", effect: { lamports: plan.allocatedLamports } });
  let row = (await store.load(mint))!;
  assert.equal(row.creditLamports, "0");
  assert.deepEqual(row.legCarry, { [unfunded]: "30010" });
  assert.ok(row.lastPayoutAt);

  // The carry is added to the next share once it clears rent.
  const next = planAutomationPayout({
    job: { ...row, creditLamports: "100000000" }, balance: 200_000_000n, rent, fee: 5_600n, existing: new Set([funded]),
  });
  assert.deepEqual(next.nextCarry, {});
  assert.ok(next.transfers.some(({ address: to, lamports }) => to === unfunded && lamports === "1030010"));

  // If every leg is below rent, the allocation moves to carry in the database (no transaction).
  const dust = planAutomationPayout({
    job: { ...row, creditLamports: "5000" }, balance: 60_000_000n, rent, fee: 5_600n, existing: new Set(),
  });
  assert.equal(dust.transfers.length, 0);
  await pool.query("UPDATE feeos_automations SET credit_lamports = 5000 WHERE mint = $1", [mint]);
  await store.carryForward(mint, token, BigInt(dust.allocatedLamports), dust.priorCarry, dust.nextCarry);
  row = (await store.load(mint))!;
  assert.equal(row.creditLamports, "0");
  assert.equal(Object.values(row.legCarry).reduce((sum, value) => sum + BigInt(value), 0n), 35_010n);

  // Drained gas is restored from the allocation before paying.
  const low = planAutomationPayout({
    job: { ...row, legCarry: {}, creditLamports: "20000000" }, balance: 25_000_000n, rent, fee: 5_600n,
    existing: new Set([funded, unfunded]),
  });
  assert.equal(low.topupLamports, String(10_000_000 + 5_600 - 5_000_000));
  void projectWallet;
});

test("expired attempts retry automatically; failures back off and block only after repeats", { skip }, async (t) => {
  const { pool, store, mint } = await enrolled(t);
  const journal = store.journal<{ phase: "claim" }>(mint);
  let { lease: token } = await lease(store);
  await journal.queue(token, { signature: "a-1", wire: "w", lastValidBlockHeight: 10, operation: { phase: "claim" } });
  await journal.settle(token, "a-1", { state: "expired" });
  let row = (await store.load(mint))!;
  assert.equal(row.state, "active");
  assert.equal(row.consecutiveFailures, 0);
  assert.match(row.note ?? "", /expired/);
  // A new attempt can be queued immediately.
  await journal.queue(token, { signature: "a-2", wire: "w", lastValidBlockHeight: 10, operation: { phase: "claim" } });
  await journal.settle(token, "a-2", { state: "failed" });
  row = (await store.load(mint))!;
  assert.equal(row.state, "active");
  assert.equal(row.consecutiveFailures, 1);
  await store.release(mint, token, 1);
  const { rows } = await pool.query<{ wait: number }>(
    "SELECT EXTRACT(EPOCH FROM next_check - clock_timestamp()) AS wait FROM feeos_automations WHERE mint = $1", [mint]);
  assert.ok(rows[0].wait > 30, "failures back off exponentially");

  await pool.query("UPDATE feeos_automations SET next_check = clock_timestamp() WHERE mint = $1", [mint]);
  ({ lease: token } = await lease(store));
  for (let i = 2; i <= MAX_CONSECUTIVE_FAILURES; i++) {
    await journal.queue(token, { signature: `f-${i}`, wire: "w", lastValidBlockHeight: 10, operation: { phase: "claim" } });
    await journal.settle(token, `f-${i}`, { state: "failed" });
  }
  row = (await store.load(mint))!;
  assert.equal(row.state, "blocked");
  await store.release(mint, token, 1);

  const admin = automationAdmin(pool);
  assert.equal(await admin.apply("unblock", mint, "operator:test", "checked receipts"), true);
  row = (await store.load(mint))!;
  assert.equal(row.state, "active");
  assert.equal(row.consecutiveFailures, 0);
  assert.equal(await admin.apply("pause", mint, "operator:test"), true);
  assert.equal((await store.load(mint))!.paused, true);
  const audit = await admin.audit(mint);
  assert.deepEqual(audit.map(({ action }) => action), ["pause", "unblock"]);

  assert.equal(await store.sendingEnabled(), true);
  await admin.killSwitch(false, "operator:test", "incident");
  assert.equal(await store.sendingEnabled(), false);
  const listed = await admin.list();
  assert.equal(listed.control.sendingEnabled, false);
  assert.ok(!JSON.stringify(listed).includes("ciphertext"), "listing never includes key material");
});

test("the deployment is immutable after setup", { skip }, async (t) => {
  const { pool, store, mint, owner } = await enrolled(t, { activate: false });
  // Still editable during setup.
  await pool.query("UPDATE feeos_automations SET minimum_claim_lamports = 20000000 WHERE mint = $1", [mint]);
  await store.activate(owner, mint, ACTIVATED);
  for (const change of [
    "legs = '[]'", "project_wallet = 'x'", "encrypted_key = 'x'", "owner_wallet = 'x'",
    "flow_version = 2", "minimum_claim_lamports = 30000000", "key_version = 2", "state = 'setup'",
  ])
    await assert.rejects(
      pool.query(`UPDATE feeos_automations SET ${change} WHERE mint = $1`, [mint]),
      (error: { code?: string }) => error.code === "55000",
      change,
    );
  await assert.rejects(pool.query("DELETE FROM feeos_automations WHERE mint = $1", [mint]), /automation_locked/);
  // Accounting and operational columns still change.
  await pool.query("UPDATE feeos_automations SET credit_lamports = 5, paused = true WHERE mint = $1", [mint]);
});

test("saving a flow is refused for a mint with a deployment", { skip }, async (t) => {
  const { pool, owner, mint } = await enrolled(t, { activate: false });
  const router = createRouterService(pool, new Connection("https://primary.example"));
  const legs = [{ type: "wallet", label: "Team", address: address(), bps: 10_000 }];
  await assert.rejects(router.saveFlow(owner, { mint, legs }), { status: 409, code: "automation_in_setup" });
  await automationStore(pool).activate(owner, mint, ACTIVATED);
  await assert.rejects(router.saveFlow(owner, { mint, legs }), { status: 409, code: "automation_locked" });
});

test("setup can be cancelled only once a prepared lock has expired, and blocks new setup messages", { skip }, async (t) => {
  const { pool, store, owner, mint } = await enrolled(t, { activate: false });
  assert.equal(await store.saveSetupMessage(mint, "lock", "message", 1_000), true);
  assert.deepEqual(await store.cancel(owner, mint, 950, 1_000), { cancelled: null, lockPending: true });
  const { cancelled } = await store.cancel(owner, mint, 950, 1_001);
  assert.equal(cancelled?.state, "cancelled");
  assert.equal(await store.saveSetupMessage(mint, "lock", "message", 2_000), false);
  await assert.rejects(store.activate(owner, mint, ACTIVATED).then((row) => {
    if (row?.state !== "active") throw new Error("not activated");
  }), /not activated/);

  // The worker picks up the cancelled deployment to refund the funding.
  const { job, lease: token } = await lease(store);
  assert.equal(job.state, "cancelled");
  const journal = store.journal<{ phase: "refund" }>(mint);
  await journal.queue(token, { signature: "refund-1", wire: "w", lastValidBlockHeight: 10, operation: { phase: "refund" } });
  await journal.settle(token, "refund-1", { state: "finalized", effect: { lamports: "49990000" } });
  await store.release(mint, token, 1);
  assert.ok((await store.load(mint))!.refundedAt);
  assert.equal(await store.acquire(), null);
  // A refunded enrollment can be archived to free the mint; the snapshot keeps the key.
  assert.equal(await store.archiveRefunded(mint, "owner:test"), true);
  const { rows } = await pool.query("SELECT snapshot->'deployment'->>'encrypted_key' AS key FROM feeos_automation_archive");
  assert.equal(rows[0].key, "ciphertext");
});

test("surplus is swept only while the scan is current", { skip }, async (t) => {
  const { pool, store, mint } = await enrolled(t);
  const { lease: token } = await lease(store);
  await pool.query("UPDATE feeos_automations SET scanned_signature = 'tip' WHERE mint = $1", [mint]);
  await pool.query("INSERT INTO feeos_automation_scan_queue (signature, mint, slot) VALUES ('queued', $1, 950)", [mint]);
  assert.equal(await store.sweep(mint, token, "tip", 5_000_000n), false);
  await pool.query("DELETE FROM feeos_automation_scan_queue");
  assert.equal(await store.sweep(mint, token, "older", 5_000_000n), false);
  assert.equal(await store.sweep(mint, token, "tip", 5_000_000n), true);
  assert.equal((await store.load(mint))!.creditLamports, "5000000");
});

