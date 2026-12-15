import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test, type TestContext } from "node:test";
import { PostgresFeeLedger } from "../src/db/ledger.ts";
import { runMigrations } from "../src/db/migrate.ts";
import { isolatedDatabase, skipDatabase as skip } from "./support/database.ts";
import { activateProject, freshKey, signature } from "./support/ledger.ts";

const max = "18446744073709551615";

async function fixture(t: TestContext) {
  const pool = await isolatedDatabase(t);
  await runMigrations(pool);
  return { pool, ledger: new PostgresFeeLedger(pool) };
}

test(
  "credits a finalized receipt only once and pins its verified fee asset and wallet",
  { skip },
  async (t) => {
    const { pool, ledger } = await fixture(t);
    const { mint, credit } = await activateProject(pool);
    assert.equal(await ledger.getBalance(freshKey()), null);
    const first = credit(max);
    assert.deepEqual(
      (
        await Promise.all([
          ledger.recordFinalizedCredit(first),
          ledger.recordFinalizedCredit(first),
        ])
      ).sort(),
      ["existing", "recorded"],
    );
    assert.equal(await ledger.recordFinalizedCredit(credit(max)), "recorded");
    assert.deepEqual(await ledger.getBalance(mint), {
      creditedBaseUnits: "36893488147419103230",
      settledBaseUnits: "0",
      reservedBaseUnits: "0",
      availableBaseUnits: "36893488147419103230",
    });
    await assert.rejects(
      ledger.recordFinalizedCredit({ ...first, amountBaseUnits: "17" }),
      { code: "credit_conflict" },
    );
    await assert.rejects(
      ledger.recordFinalizedCredit({ ...first, slot: 101 }),
      { code: "credit_conflict" },
    );
    for (const patch of [
      { revenueWallet: freshKey() },
      { quoteMint: freshKey() },
      { quoteTokenProgram: freshKey() },
      { slot: 99 },
    ]) {
      await assert.rejects(
        ledger.recordFinalizedCredit({ ...credit("1"), ...patch }),
        { code: "credit_context_mismatch" },
      );
    }
    await assert.rejects(
      ledger.recordFinalizedCredit({ ...credit("1"), mint: freshKey() }),
      { code: "project_not_active" },
    );
    await assert.rejects(ledger.recordFinalizedCredit(credit("0")), {
      code: "ledger_invalid_amount",
    });
    await assert.rejects(
      ledger.recordFinalizedCredit(credit("18446744073709551616")),
      { code: "ledger_invalid_amount" },
    );
    await assert.rejects(
      ledger.recordFinalizedCredit({
        ...credit("1"),
        signature: "1".repeat(64),
      }),
      { code: "ledger_invalid_signature" },
    );
    await assert.rejects(
      ledger.recordFinalizedCredit({
        ...credit("1"),
        slot: Number.MAX_SAFE_INTEGER + 1,
      }),
      { code: "ledger_invalid_slot" },
    );
  },
);

test(
  "only one capped payout reserves funds and retries retain the active split",
  { skip },
  async (t) => {
    const { pool, ledger } = await fixture(t);
    const { mint, credit, plan, projects, draftFields } =
      await activateProject(pool);
    const reserve = {
      mint,
      requestId: randomUUID(),
      minimumBaseUnits: "50",
      maximumBaseUnits: "200",
    };
    assert.deepEqual(await ledger.reservePayout(reserve), {
      status: "below_minimum",
      availableBaseUnits: "0",
    });
    await ledger.recordFinalizedCredit(credit("300"));
    const [first, second] = await Promise.all([
      ledger.reservePayout(reserve),
      ledger.reservePayout({ ...reserve, requestId: randomUUID() }),
    ]);
    assert(
      first.status !== "below_minimum" && second.status !== "below_minimum",
    );
    assert.deepEqual([first.status, second.status].sort(), [
      "payout_pending",
      "reserved",
    ]);
    const payout = first.payout;
    assert.deepEqual(second.payout, payout);
    assert.deepEqual(await ledger.getUnresolvedPayout(mint), payout);
    assert.equal(payout.amountBaseUnits, "200");
    assert.equal(payout.draftVersion, 1);
    assert.deepEqual(payout.compiledPlan, plan);

    assert.equal(
      (
        await projects.saveDraft({
          ...draftFields,
          expectedVersion: 1,
          compiledHash: "a".repeat(64),
        })
      ).status,
      "saved",
    );
    const restartedLedger = new PostgresFeeLedger(pool);
    const retry = { ...reserve, requestId: payout.id };
    assert.deepEqual(await restartedLedger.reservePayout(retry), {
      status: "existing",
      payout,
    });
    await assert.rejects(
      restartedLedger.reservePayout({ ...retry, maximumBaseUnits: "201" }),
      { code: "payout_conflict" },
    );
    assert.equal(
      (await restartedLedger.getBalance(mint))?.availableBaseUnits,
      "100",
    );
  },
);

test(
  "an ambiguous settlement replays the same outcome and never debits twice",
  { skip },
  async (t) => {
    const { pool, ledger } = await fixture(t);
    const { mint, credit } = await activateProject(pool);
    await ledger.recordFinalizedCredit(credit("120"));
    const request = {
      mint,
      requestId: randomUUID(),
      minimumBaseUnits: "5",
      maximumBaseUnits: "100",
    };
    const reserved = await ledger.reservePayout(request);
    assert.equal(reserved.status, "reserved");
    const settlement = {
      mint,
      payoutId: request.requestId,
      signature: signature(),
      slot: 102,
    };
    await assert.rejects(
      ledger.settleFinalizedPayout({ ...settlement, slot: 99 }),
      { code: "payout_conflict" },
    );
    await assert.rejects(async () => {
      await ledger.settleFinalizedPayout(settlement);
      throw new Error("Process exited before returning the acknowledgement");
    }, /Process exited/);
    const restartedLedger = new PostgresFeeLedger(pool);
    assert.equal(
      await restartedLedger.settleFinalizedPayout(settlement),
      "existing",
    );
    await assert.rejects(
      restartedLedger.settleFinalizedPayout({
        ...settlement,
        signature: signature(),
      }),
      { code: "payout_conflict" },
    );
    assert.equal(await restartedLedger.getUnresolvedPayout(mint), null);
    const retry = await restartedLedger.reservePayout(request);
    assert.equal(retry.status, "existing");
    assert.equal(retry.payout.settledSignature, settlement.signature);
    assert.deepEqual(await restartedLedger.getBalance(mint), {
      creditedBaseUnits: "120",
      settledBaseUnits: "100",
      reservedBaseUnits: "0",
      availableBaseUnits: "20",
    });

    const second = await activateProject(pool);
    await ledger.recordFinalizedCredit(second.credit("120"));
    const secondId = randomUUID();
    assert.equal(
      (
        await ledger.reservePayout({
          ...request,
          mint: second.mint,
          requestId: secondId,
        })
      ).status,
      "reserved",
    );
    await assert.rejects(
      ledger.settleFinalizedPayout({
        ...settlement,
        mint: second.mint,
        payoutId: secondId,
      }),
      { code: "payout_conflict" },
    );
    assert.equal((await ledger.getUnresolvedPayout(second.mint))?.id, secondId);
  },
);

test(
  "a local write failure after a finalized receipt leaves each ledger operation replayable",
  { skip },
  async (t) => {
    const { pool, ledger } = await fixture(t);
    const { mint, credit } = await activateProject(pool);
    const first = credit("100");
    const blockWrite = () =>
      pool.query(`
    CREATE OR REPLACE FUNCTION test_ledger_write_failure() RETURNS trigger LANGUAGE plpgsql
      AS $$ BEGIN RAISE EXCEPTION 'Injected ledger account write failure'; END; $$;
    CREATE TRIGGER test_ledger_write_failure BEFORE UPDATE ON feeos_ledger_accounts
      FOR EACH ROW EXECUTE FUNCTION test_ledger_write_failure();
  `);
    const unblockWrite = () =>
      pool.query(
        "DROP TRIGGER test_ledger_write_failure ON feeos_ledger_accounts",
      );

    await blockWrite();
    await assert.rejects(
      ledger.recordFinalizedCredit(first),
      /Injected ledger account write failure/,
    );
    assert.equal((await ledger.getBalance(mint))?.creditedBaseUnits, "0");
    await unblockWrite();
    assert.equal(await ledger.recordFinalizedCredit(first), "recorded");

    const request = {
      mint,
      requestId: randomUUID(),
      minimumBaseUnits: "10",
      maximumBaseUnits: "40",
    };
    await blockWrite();
    await assert.rejects(
      ledger.reservePayout(request),
      /Injected ledger account write failure/,
    );
    assert.equal(await ledger.getPayout(mint, request.requestId), null);
    assert.equal((await ledger.getBalance(mint))?.availableBaseUnits, "100");
    await unblockWrite();
    assert.equal((await ledger.reservePayout(request)).status, "reserved");

    const settlement = {
      mint,
      payoutId: request.requestId,
      signature: signature(),
      slot: 101,
    };
    await blockWrite();
    await assert.rejects(
      ledger.settleFinalizedPayout(settlement),
      /Injected ledger account write failure/,
    );
    assert.equal(
      (await ledger.getUnresolvedPayout(mint))?.id,
      request.requestId,
    );
    assert.equal((await ledger.getBalance(mint))?.reservedBaseUnits, "40");
    await unblockWrite();
    const restartedLedger = new PostgresFeeLedger(pool);
    assert.equal(
      await restartedLedger.settleFinalizedPayout(settlement),
      "settled",
    );
    assert.equal(
      await restartedLedger.settleFinalizedPayout(settlement),
      "existing",
    );
    assert.equal(
      (await restartedLedger.getBalance(mint))?.availableBaseUnits,
      "60",
    );
  },
);
