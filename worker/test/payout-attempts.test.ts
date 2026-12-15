import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test, type TestContext } from "node:test";
import { NATIVE_MINT, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import {
  Keypair,
  SystemProgram,
  TransactionMessage,
  VersionedTransaction,
  type Connection,
  type VersionedTransactionResponse,
} from "@solana/web3.js";
import bs58 from "bs58";
import { PostgresFeeLedger } from "../src/db/ledger.ts";
import { runMigrations } from "../src/db/migrate.ts";
import { PostgresPayoutAttempts } from "../src/db/payout-attempts.ts";
import { createPayoutDelivery } from "../src/payouts/delivery.ts";
import { MAINNET_GENESIS_HASH } from "../src/solana/connection.ts";
import { isolatedDatabase, skipDatabase as skip } from "./support/database.ts";
import { activateProject } from "./support/ledger.ts";

const owner = Keypair.generate();
const payer = Keypair.generate();
const recipient = Keypair.generate().publicKey;
const lastValidBlockHeight = 600;
const minContextSlot = 500;

function artifact() {
  const message = new TransactionMessage({
    payerKey: payer.publicKey,
    recentBlockhash: Keypair.generate().publicKey.toBase58(),
    instructions: [
      SystemProgram.transfer({
        fromPubkey: owner.publicKey,
        toPubkey: recipient,
        lamports: 50n,
      }),
    ],
  }).compileToV0Message();
  const wire = new VersionedTransaction(message);
  const unsignedTransactionBase64 = Buffer.from(wire.serialize()).toString(
    "base64",
  );
  wire.sign([payer, owner]);
  const signedTransactionBase64 = Buffer.from(wire.serialize()).toString(
    "base64",
  );
  const signatures = wire.signatures.map((value) => bs58.encode(value));
  const receipt: VersionedTransactionResponse = {
    slot: minContextSlot + 4,
    transaction: { message, signatures },
    meta: { fee: 10_000, preBalances: [], postBalances: [], err: null },
    version: 0,
  };
  return {
    unsignedTransactionBase64,
    lastValidBlockHeight,
    minContextSlot,
    signedTransactionBase64,
    receipt,
    signature: signatures[0],
  };
}

function rpc(name: string) {
  const requests: string[] = [];
  const sent: string[] = [];
  const state = {
    height: lastValidBlockHeight,
    status: null as "processed" | "confirmed" | "finalized" | null,
    receipt: null as VersionedTransactionResponse | null,
    send: async (bytes: Uint8Array) =>
      bs58.encode(VersionedTransaction.deserialize(bytes).signatures[0]),
    readHeight: async () => state.height,
  };
  const connection = {
    rpcEndpoint: `https://${name}.example.invalid`,
    async getGenesisHash() {
      return MAINNET_GENESIS_HASH;
    },
    async getSignatureStatuses([signature]: string[]) {
      requests.push(signature);
      return {
        context: { slot: minContextSlot },
        value: [state.status && { confirmationStatus: state.status }],
      };
    },
    async getTransaction(signature: string, options: { commitment: string }) {
      assert.equal(options.commitment, "finalized");
      requests.push(signature);
      return state.receipt;
    },
    getBlockHeight: () => state.readHeight(),
    async sendRawTransaction(
      bytes: Uint8Array,
      options: { skipPreflight: boolean },
    ) {
      assert.equal(options.skipPreflight, false);
      sent.push(Buffer.from(bytes).toString("base64"));
      return state.send(bytes);
    },
  } as unknown as Connection;
  return { connection, requests, sent, state };
}

async function fixture(t: TestContext) {
  const pool = await isolatedDatabase(t);
  await runMigrations(pool);
  const project = await activateProject(pool, {
    revenueWallet: owner.publicKey.toBase58(),
    recipientWallet: recipient.toBase58(),
    quoteMint: NATIVE_MINT.toBase58(),
    quoteTokenProgram: TOKEN_PROGRAM_ID.toBase58(),
    quoteDecimals: 9,
  });
  const { mint } = project;
  const payoutId = randomUUID();
  const ledger = new PostgresFeeLedger(pool);
  await ledger.recordFinalizedCredit(project.credit("100"));
  const reserve = await ledger.reservePayout({
    mint,
    requestId: payoutId,
    minimumBaseUnits: "50",
    maximumBaseUnits: "50",
  });
  assert.equal(reserve.status, "reserved");
  const attempts = new PostgresPayoutAttempts(pool);
  const primary = rpc("primary");
  const secondary = rpc("secondary");
  const options = {
    attempts,
    ledger,
    primary: primary.connection,
    secondary: secondary.connection,
  };
  const delivery = await createPayoutDelivery(options);
  const key = { mint, payoutId };
  const prepare = async (tx: ReturnType<typeof artifact>) =>
    attempts.prepare({ ...key, ...tx });
  const register = async (attemptId: string, tx: ReturnType<typeof artifact>) =>
    delivery.registerSigned({
      ...key,
      attemptId,
      signedTransactionBase64: tx.signedTransactionBase64,
    });
  return {
    pool,
    key,
    attempts,
    ledger,
    delivery,
    primary,
    secondary,
    options,
    prepare,
    register,
  };
}

test(
  "persists one preparation and rejects resent or mismatched signed artifacts before broadcasting",
  { skip },
  async (t) => {
    const f = await fixture(t);
    const tx = artifact();
    const other = artifact();
    const [first, second] = await Promise.all([
      f.prepare(tx),
      f.prepare(other),
    ]);
    assert.equal(first.id, second.id);
    const stored =
      first.unsignedTransactionBase64 === tx.unsignedTransactionBase64
        ? tx
        : other;
    const mismatch = stored === tx ? other : tx;
    await assert.rejects(f.register(first.id, mismatch), /message differs/);
    assert.equal(
      (await f.delivery.reconcile({ ...f.key, broadcast: true }))?.status,
      "prepared",
    );
    assert.deepEqual(f.primary.sent, []);
    assert.deepEqual(await f.attempts.listSigned(null, 10), []);
    const oneSignature = VersionedTransaction.deserialize(
      Buffer.from(stored.unsignedTransactionBase64, "base64"),
    );
    oneSignature.sign([payer]);
    await assert.rejects(
      f.register(first.id, {
        ...stored,
        signedTransactionBase64: Buffer.from(oneSignature.serialize()).toString(
          "base64",
        ),
      }),
      /required signatures/,
    );
    assert.equal(
      (await f.register(first.id, stored)).signature,
      stored.signature,
    );
    const [queued] = await f.attempts.listSigned(null, 1);
    assert.deepEqual(queued, { ...f.key, sequence: "1" });
    assert.deepEqual(await f.attempts.listSigned(queued.sequence, 1), []);
    const afterRestart = await createPayoutDelivery({
      ...f.options,
      attempts: new PostgresPayoutAttempts(f.pool),
    });
    assert.equal((await afterRestart.reconcile(f.key))?.status, "signed");
    assert.deepEqual(f.primary.sent, []);
    assert.equal((await f.register(first.id, stored)).id, first.id);
    await afterRestart.reconcile({ ...f.key, broadcast: true });
    assert.deepEqual(f.primary.sent, [stored.signedTransactionBase64]);
  },
);

test(
  "recovers from ambiguous send and local failures around settlement without a second payout",
  { skip },
  async (t) => {
    const f = await fixture(t);
    const tx = artifact();
    const preparation = await f.prepare(tx);
    await f.register(preparation.id, tx);
    f.primary.state.send = async () => {
      f.primary.state.receipt = tx.receipt;
      f.primary.state.status = "finalized";
      throw new Error(
        "Injected lost response after Solana accepted the transaction",
      );
    };
    const pending = await f.delivery.reconcile({ ...f.key, broadcast: true });
    assert.equal(pending?.status, "signed");
    assert.match(pending?.lastNote ?? "", /outcome unknown/);

    const beforeCommit = await createPayoutDelivery({
      ...f.options,
      ledger: {
        async settleFinalizedPayout() {
          throw new Error("Injected local failure before settlement");
        },
      },
    });
    await assert.rejects(
      beforeCommit.reconcile({ ...f.key, broadcast: true }),
      /failure before settlement/,
    );
    assert.equal(
      (await f.attempts.get(f.key.mint, f.key.payoutId))?.status,
      "signed",
    );
    assert.equal(
      (await f.ledger.getPayout(f.key.mint, f.key.payoutId))?.settledSignature,
      null,
    );

    const afterCommit = await createPayoutDelivery({
      ...f.options,
      ledger: {
        async settleFinalizedPayout(effect) {
          await f.ledger.settleFinalizedPayout(effect);
          throw new Error("Injected crash after settlement commit");
        },
      },
    });
    await assert.rejects(
      afterCommit.reconcile({ ...f.key, broadcast: true }),
      /crash after settlement commit/,
    );
    const restarted = await createPayoutDelivery(f.options);
    assert.equal(
      (await restarted.reconcile({ ...f.key, broadcast: true }))?.status,
      "finalized",
    );
    assert.deepEqual(await f.attempts.listSigned(null, 10), []);
    assert.equal(
      (await f.ledger.getPayout(f.key.mint, f.key.payoutId))?.settledSignature,
      tx.signature,
    );
    assert.deepEqual(f.primary.sent, [tx.signedTransactionBase64]);
  },
);

test(
  "keeps the original attempt across ambiguous expiry and only retries after both archives agree",
  { skip },
  async (t) => {
    const f = await fixture(t);
    const tx = artifact();
    const first = await f.prepare(tx);
    await f.register(first.id, tx);
    f.primary.state.height = lastValidBlockHeight + 1;
    assert.match(
      (await f.delivery.reconcile(f.key))?.lastNote ?? "",
      /independent RPC/,
    );
    assert.equal((await f.prepare(artifact())).id, first.id);
    f.secondary.state.height = lastValidBlockHeight + 1;
    f.secondary.state.status = "confirmed";
    assert.equal((await f.delivery.reconcile(f.key))?.status, "signed");
    assert.equal((await f.prepare(artifact())).id, first.id);
    f.secondary.state.status = null;
    assert.equal((await f.delivery.reconcile(f.key))?.status, "expired");
    assert(f.primary.requests.includes(tx.signature));
    assert(f.secondary.requests.includes(tx.signature));
    assert.notEqual((await f.prepare(artifact())).id, first.id);
    assert.equal(
      (await f.attempts.get(f.key.mint, f.key.payoutId, first.id))?.status,
      "expired",
    );
    assert.deepEqual(f.primary.sent, []);
  },
);

function gate() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

test(
  "a stale worker cannot send an attempt closed while it waited for the RPC",
  { skip },
  async (t) => {
    const f = await fixture(t);
    const tx = artifact();
    const first = await f.prepare(tx);
    await f.register(first.id, tx);
    const started = gate();
    const resume = gate();
    f.primary.state.readHeight = async () => {
      const height = f.primary.state.height;
      f.primary.state.readHeight = async () => f.primary.state.height;
      started.release();
      await resume.promise;
      return height;
    };
    const stale = f.delivery.reconcile({ ...f.key, broadcast: true });
    await started.promise;
    try {
      f.primary.state.height = lastValidBlockHeight + 1;
      f.secondary.state.height = lastValidBlockHeight + 1;
      assert.equal((await f.delivery.reconcile(f.key))?.status, "expired");
      assert.notEqual((await f.prepare(artifact())).id, first.id);
    } finally {
      resume.release();
      await stale;
    }
    assert.deepEqual(f.primary.sent, []);
  },
);

test(
  "settles a matching secondary receipt and refuses an unrelated finalized failure",
  { skip },
  async (t) => {
    const f = await fixture(t);
    const tx = artifact();
    const first = await f.prepare(tx);
    await f.register(first.id, tx);
    const unrelated = artifact().receipt;
    assert(unrelated.meta);
    f.primary.state.receipt = {
      ...unrelated,
      meta: {
        ...unrelated.meta,
        err: { InstructionError: [0, "InsufficientFunds"] },
      },
    };
    await assert.rejects(f.delivery.reconcile(f.key), /message differs/);
    assert.equal(
      (await f.attempts.get(f.key.mint, f.key.payoutId))?.status,
      "signed",
    );
    f.primary.state.receipt = null;
    f.primary.state.height = lastValidBlockHeight + 1;
    f.secondary.state.height = lastValidBlockHeight + 1;
    f.secondary.state.receipt = tx.receipt;
    assert.equal((await f.delivery.reconcile(f.key))?.status, "finalized");
    assert.deepEqual(f.primary.sent, []);
  },
);

test(
  "a verified finalized failure closes its attempt without spending the payout reservation",
  { skip },
  async (t) => {
    const f = await fixture(t);
    const tx = artifact();
    const first = await f.prepare(tx);
    await f.register(first.id, tx);
    assert(tx.receipt.meta);
    f.primary.state.receipt = {
      ...tx.receipt,
      meta: {
        ...tx.receipt.meta,
        err: { InstructionError: [0, "InsufficientFunds"] },
      },
    };
    assert.equal((await f.delivery.reconcile(f.key))?.status, "failed");
    const payout = await f.ledger.getUnresolvedPayout(f.key.mint);
    assert.equal(payout?.id, f.key.payoutId);
    assert.equal(payout?.amountBaseUnits, "50");
    assert.notEqual((await f.prepare(artifact())).id, first.id);
    assert.deepEqual(f.primary.sent, []);
  },
);
