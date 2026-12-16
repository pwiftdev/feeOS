import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test, type TestContext } from "node:test";
import { Keypair } from "@solana/web3.js";
import { payoutShares, planAutomationPayout, splitShares } from "../src/automation/engine-solana.ts";
import { actionLegFor, clearLegBackoff, deferLeg, legKey, readyActionLeg } from "../src/automation/legs.ts";
import { automationPolicy } from "../src/automation/policy.ts";
import { automationStore } from "../src/automation/store.ts";
import { runMigrations } from "../src/db/migrate.ts";
import type { Leg } from "../src/router/legs.ts";
import { isolatedDatabase, skipDatabase as skip } from "./support/database.ts";

const address = () => Keypair.generate().publicKey.toBase58();
const rent = 890_880n;

async function deployed(t: TestContext, legs: Leg[]) {
  const pool = await isolatedDatabase(t);
  await runMigrations(pool);
  const store = automationStore(pool);
  const owner = address();
  const mint = address();
  const projectWallet = address();
  const trialRun = randomUUID();
  await pool.query("INSERT INTO feeos_flows (wallet, mint, legs) VALUES ($1, $2, $3)", [owner, mint, JSON.stringify(legs)]);
  await pool.query(
    `INSERT INTO feeos_runs (id, wallet, mint, flow_version, claim_lamports, allocations, steps, status, trial_simulated)
     VALUES ($1, $2, $3, 1, 0, '[]', '[]', 'completed', true)`,
    [trialRun, owner, mint],
  );
  assert.ok(await store.register({
    mint, owner, projectWallet, encryptedKey: "ciphertext", keyVersion: 1, flowVersion: 1, trialRun, legs,
    minimumClaimLamports: 10_000_000, maximumPayoutLamports: 1_000_000_000,
    feeReserveLamports: 10_000_000, gasTargetLamports: 50_000_000, scanFloorSlot: 500,
  }));
  await store.activate(owner, mint, 900);
  const leased = await store.acquire();
  assert.ok(leased);
  return { pool, store, owner, mint, projectWallet, lease: leased.lease };
}

test("every leg type can be deployed, and an unassigned remainder belongs to the creator", () => {
  const owner = address();
  const team = address();
  const policy = automationPolicy(owner, [
    { type: "buyback_burn", bps: 2_000 },
    { type: "usdc", label: "Treasury", address: team, bps: 2_000 },
    { type: "liquidity", bps: 3_000 },
    { type: "holder_rewards", bps: 1_000 },
  ], 10_000_000);
  assert.equal(policy.legs.length, 4);
  const shares = payoutShares({ legs: policy.legs, owner, projectWallet: address(), mint: address() });
  assert.deepEqual(shares.map(({ key, wallet, bps }) => [key, wallet, bps]), [
    ["buyback_burn", false, 2_000],
    [`usdc:${team}`, false, 2_000],
    ["liquidity", false, 3_000],
    ["holder_rewards", false, 1_000],
    [owner, true, 2_000],
  ]);
  // The split is exact: rounding dust goes to the largest share.
  const split = splitShares(shares, 1_000_003n);
  assert.equal([...split.values()].reduce((sum, value) => sum + value, 0n), 1_000_003n);
  assert.equal(split.get("liquidity"), 300_003n);
});

test("payouts pay wallets now and fill a bucket for each action leg", () => {
  const owner = address();
  const team = address();
  const legs: Leg[] = [
    { type: "wallet", label: "Team", address: team, bps: 5_000 },
    { type: "buyback_burn", bps: 3_000 },
    { type: "holder_rewards", bps: 1_000 },
  ];
  const plan = planAutomationPayout({
    job: {
      mint: address(), owner, legs, projectWallet: address(), creditLamports: "100000000", legCarry: {},
      maximumPayoutLamports: "1000000000", feeReserveLamports: "10000000",
    },
    balance: 200_000_000n, rent, fee: 5_600n, existing: new Set([team, owner]),
  });
  assert.deepEqual(plan.transfers, [
    { address: team, lamports: "50000000" },
    { address: owner, lamports: "10000000" },
  ]);
  assert.deepEqual(plan.nextCarry, { buyback_burn: "30000000", holder_rewards: "10000000" });
});

test("a ready bucket is spent in slices of at most one payout, and failing legs wait", () => {
  clearLegBackoff();
  const mint = address();
  const legs: Leg[] = [{ type: "buyback_burn", bps: 5_000 }, { type: "usdc", label: "T", address: address(), bps: 5_000 }];
  const usdcKey = legKey(legs[1]);
  const input = {
    mint, legs, maximumPayoutLamports: "1000000000",
    legCarry: { buyback_burn: "2500000000", [usdcKey]: "9000000" },
  };
  assert.deepEqual(readyActionLeg(input, 0), { key: "buyback_burn", lamports: "1000000000" });
  deferLeg(mint, "buyback_burn", 0);
  // The USDC bucket is below its 0.01 SOL minimum, so nothing else is ready yet.
  assert.equal(readyActionLeg(input, 1), null);
  assert.deepEqual(
    readyActionLeg({ ...input, legCarry: { ...input.legCarry, [usdcKey]: "10000000" } }, 1),
    { key: usdcKey, lamports: "10000000" },
  );
  assert.equal(actionLegFor(legs, usdcKey), legs[1]);
  assert.equal(actionLegFor(legs, "liquidity"), null);
  clearLegBackoff();
});

test("a leg step spends its bucket in the ledger and refuses a stale carry", { skip }, async (t) => {
  const team = address();
  const legs: Leg[] = [
    { type: "wallet", label: "Team", address: team, bps: 5_000 },
    { type: "buyback_burn", bps: 3_000 },
    { type: "holder_rewards", bps: 2_000 },
  ];
  const { store, mint, lease } = await deployed(t, legs);
  const journal = store.journal<{
    phase: "claim" | "payout" | "leg" | "refund"; allocatedLamports?: string;
    priorCarry?: Record<string, string>; nextCarry?: Record<string, string>; legKey?: string;
  }>(mint);
  await journal.queue(lease, { signature: "claim", wire: "w", lastValidBlockHeight: 10, operation: { phase: "claim" } });
  await journal.settle(lease, "claim", { state: "finalized", effect: { lamports: "100000000" } });

  const row = (await store.load(mint))!;
  const plan = planAutomationPayout({ job: row, balance: 200_000_000n, rent, fee: 5_600n, existing: new Set([team]) });
  await journal.queue(lease, {
    signature: "payout", wire: "w", lastValidBlockHeight: 10,
    operation: { phase: "payout", allocatedLamports: plan.allocatedLamports, priorCarry: plan.priorCarry, nextCarry: plan.nextCarry },
  });
  await journal.settle(lease, "payout", { state: "finalized", effect: { lamports: plan.allocatedLamports } });
  const paid = (await store.load(mint))!;
  assert.equal(paid.creditLamports, "0");
  assert.deepEqual(paid.legCarry, { buyback_burn: "30000000", holder_rewards: "20000000" });

  clearLegBackoff();
  const ready = readyActionLeg(paid, 0);
  assert.deepEqual(ready, { key: "buyback_burn", lamports: "30000000" });
  await journal.queue(lease, {
    signature: "buyback", wire: "w", lastValidBlockHeight: 10,
    operation: { phase: "leg", legKey: "buyback_burn", priorCarry: paid.legCarry, nextCarry: { holder_rewards: "20000000" } },
  });
  // A failed leg keeps its bucket for a retry.
  await journal.settle(lease, "buyback", { state: "failed" });
  assert.deepEqual((await store.load(mint))!.legCarry, paid.legCarry);
  await journal.queue(lease, {
    signature: "buyback-2", wire: "w", lastValidBlockHeight: 10,
    operation: { phase: "leg", legKey: "buyback_burn", priorCarry: paid.legCarry, nextCarry: { holder_rewards: "20000000" } },
  });
  await journal.settle(lease, "buyback-2", { state: "finalized", effect: { lamports: "30000000" } });
  const spent = (await store.load(mint))!;
  assert.deepEqual(spent.legCarry, { holder_rewards: "20000000" });
  assert.equal(spent.creditLamports, "0");

  // A leg built against an older carry is never queued.
  await assert.rejects(journal.queue(lease, {
    signature: "stale", wire: "w", lastValidBlockHeight: 10,
    operation: { phase: "leg", legKey: "buyback_burn", priorCarry: paid.legCarry, nextCarry: {} },
  }));
});
