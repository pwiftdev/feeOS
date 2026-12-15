import assert from "node:assert/strict";
import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import {
  transactionRecovery,
  type SignedAttempt,
  type TransactionChain,
  type TransactionJournal,
} from "../src/solana/recovery.ts";

type Journal = TransactionJournal<{ cap: number }, number>;
const attempt: SignedAttempt<{ cap: number }> = {
  signature: "signature",
  wire: "original-bytes",
  lastValidBlockHeight: 50,
  operation: { cap: 40 },
};
type Receipt = { failed: boolean; debit: number };
const landed = {
  status: "finalized" as const,
  receipt: { failed: false, debit: 37 },
};
type Settlement = Parameters<Journal["settle"]>[2];

async function fixture(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), "feeos-journal-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "journal.json");
  let owner = "worker-a";
  const sent: string[] = [];
  type State = { pending: typeof attempt | null; settlements: Settlement[] };
  async function save(state: State) {
    await writeFile(`${file}.tmp`, JSON.stringify(state));
    await rename(`${file}.tmp`, file);
  }
  await save({ pending: null, settlements: [] });
  const read = async (): Promise<State> =>
    JSON.parse(await readFile(file, "utf8"));
  const fence = async (lease: string) =>
    assert.equal(lease, owner, "lease lost");
  const journal: Journal = {
    fence,
    pending: async () => (await read()).pending,
    async queue(lease, pending) {
      const state = await read();
      await fence(lease);
      assert.equal(state.pending, null);
      await save({ ...state, pending });
    },
    async note(lease) {
      await fence(lease);
    },
    async settle(lease, signature, settlement) {
      const state = await read();
      await fence(lease);
      assert.equal(state.pending?.signature, signature);
      await save({
        pending: null,
        settlements: [...state.settlements, settlement],
      });
    },
  };
  const chain: TransactionChain<null, typeof attempt.operation, Receipt> = {
    prepare: async () => attempt,
    async broadcast(wire) {
      assert.equal((await read()).pending?.wire, wire);
      sent.push(wire);
      return attempt.signature;
    },
    lookup: async () => ({ status: null }),
    finalizedHeight: async () => 49,
    expirationProof: async () => null,
  };
  const worker = (lease = "worker-a") =>
    transactionRecovery(journal, chain, lease, (receipt, operation) => {
      if (receipt.debit > operation.cap) throw new Error("over cap");
      return receipt.debit;
    });
  return {
    journal,
    chain,
    sent,
    worker,
    read,
    takeover: () => {
      owner = "worker-b";
    },
  };
}

test("lease loss during preparation stops the old worker before it journals or sends", async (t) => {
  const f = await fixture(t);
  f.chain.prepare = async () => {
    f.takeover();
    return attempt;
  };
  await assert.rejects(f.worker().submit(null), /lease lost/);
  assert.equal((await f.read()).pending, null);
  assert.deepEqual(f.sent, []);
});

test("crash after journal commit leaves the exact bytes for the next worker", async (t) => {
  const f = await fixture(t);
  const queue = f.journal.queue;
  f.journal.queue = async (...args) => {
    await queue(...args);
    throw new Error("crash");
  };
  await assert.rejects(f.worker().submit(null), /crash/);
  assert.deepEqual(f.sent, []);
  f.takeover();
  await f.worker("worker-b").recover();
  assert.deepEqual(f.sent, [attempt.wire]);
});

test("lease loss during lookup prevents the old worker from settling a finalized receipt", async (t) => {
  const f = await fixture(t);
  await f.journal.queue("worker-a", attempt);
  f.chain.lookup = async () => {
    f.takeover();
    return landed;
  };
  await assert.rejects(f.worker().recover(), /lease lost/);
  assert.equal((await f.read()).pending?.signature, attempt.signature);
  await f.worker("worker-b").recover();
  assert.deepEqual((await f.read()).settlements, [
    { state: "finalized", effect: 37 },
  ]);
});

test("an ambiguous send that lands after lease loss settles once without another send", async (t) => {
  const f = await fixture(t);
  const broadcast = f.chain.broadcast;
  f.chain.broadcast = async (wire) => {
    await broadcast(wire);
    f.takeover();
    throw new Error("timeout");
  };
  await assert.rejects(f.worker().submit(null), /lease lost/);
  f.chain.lookup = async () => landed;
  await f.worker("worker-b").recover();
  await f.worker("worker-b").recover();
  assert.deepEqual(f.sent, [attempt.wire]);
  assert.deepEqual((await f.read()).settlements, [
    { state: "finalized", effect: 37 },
  ]);
});

test("an unobserved ambiguous send retries the stored bytes and blocks new preparation", async (t) => {
  const f = await fixture(t);
  const broadcast = f.chain.broadcast;
  f.chain.broadcast = async (wire) => {
    await broadcast(wire);
    throw new Error("timeout");
  };
  await f.worker().submit(null);
  f.chain.prepare = async () =>
    assert.fail("pending payout should block new preparation");
  await f.worker().submit(null);
  await f.worker().recover();
  assert.deepEqual(f.sent, [attempt.wire, attempt.wire]);
});

test("a post-ack settlement failure preserves the journal and restart finalizes once", async (t) => {
  const f = await fixture(t);
  await f.worker().submit(null);
  f.chain.lookup = async () => landed;
  const settle = f.journal.settle;
  f.journal.settle = async () => {
    throw new Error("commit failure");
  };
  await assert.rejects(f.worker().recover(), /commit failure/);
  assert.equal((await f.read()).pending?.signature, attempt.signature);
  assert.deepEqual((await f.read()).settlements, []);
  f.journal.settle = settle;
  f.takeover();
  await f.worker("worker-b").recover();
  assert.deepEqual(f.sent, [attempt.wire]);
  assert.deepEqual((await f.read()).settlements, [
    { state: "finalized", effect: 37 },
  ]);
});

test("expiry waits for independent non-inclusion and an independent receipt wins", async (t) => {
  const f = await fixture(t);
  await f.journal.queue("worker-a", attempt);
  f.chain.finalizedHeight = async () => 51;
  await f.worker().recover();
  assert.equal((await f.read()).pending?.signature, attempt.signature);
  f.chain.expirationProof = async () => ({
    receipt: landed.receipt,
    expired: true,
  });
  await f.worker().recover();
  assert.deepEqual((await f.read()).settlements, [
    { state: "finalized", effect: 37 },
  ]);
});

test("a confirmed signature blocks expired replacement and unrecognized effects remain pending", async (t) => {
  const f = await fixture(t);
  await f.journal.queue("worker-a", attempt);
  f.chain.finalizedHeight = async () => 51;
  f.chain.lookup = async () => ({ status: "confirmed" });
  f.chain.expirationProof = async () =>
    assert.fail("observed signature cannot expire");
  await f.worker().recover();
  f.chain.lookup = async () => ({
    status: "finalized",
    receipt: { failed: false, debit: 41 },
  });
  await f.worker().recover();
  assert.equal((await f.read()).pending?.signature, attempt.signature);
  assert.deepEqual(f.sent, []);
});

test("the Solana adapter verifies expiry through both archival providers", async () => {
  const { Connection } = await import("@solana/web3.js");
  const { MAINNET_GENESIS_HASH } = await import("../src/solana/connection.ts");
  const { makeSolanaTransactionChain } = await import("../src/solana/chain.ts");
  const a = new Connection("https://primary.example");
  const b = new Connection("https://fallback.example");
  for (const connection of [a, b]) {
    connection.getGenesisHash = async () => MAINNET_GENESIS_HASH;
    connection.getBlockHeight = async () => 55;
    connection.getSignatureStatuses = async () => ({
      context: { slot: 1 },
      value: [null],
    });
    connection.getTransaction = async () => null;
  }
  await assert.rejects(
    makeSolanaTransactionChain(a, a, async () => attempt),
    /independent/,
  );
  const chain = await makeSolanaTransactionChain(a, b, async () => attempt);
  b.getBlockHeight = async () => 50;
  assert.equal(await chain.expirationProof(attempt), null);
  b.getBlockHeight = async () => 51;
  assert.deepEqual(await chain.expirationProof(attempt), { expired: true });
  b.getSignatureStatuses = async () => ({
    context: { slot: 1 },
    value: [
      { slot: 1, confirmations: 1, confirmationStatus: "confirmed", err: null },
    ],
  });
  assert.deepEqual(await chain.expirationProof(attempt), { expired: false });
});
