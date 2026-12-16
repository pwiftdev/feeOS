import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import {
  feeSharingConfigPda,
  getPumpProgram,
  PUMP_PROGRAM_ID,
} from "@pump-fun/pump-sdk";
import { NATIVE_MINT } from "@solana/spl-token";
import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  SystemInstruction,
  SystemProgram,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import BN from "bn.js";
import bs58 from "bs58";
import { advanceAutomationStep } from "../src/automation/engine.ts";
import {
  createAutomationChain,
  type AutomationJob,
  verifyAutomationEffect,
  verifyAutomationExternalCredit,
  verifyAutomationOutcome,
} from "../src/automation/engine-solana.ts";
import { MAINNET_GENESIS_HASH } from "../src/solana/connection.ts";
import {
  type Settlement,
  type SignedAttempt,
  type TransactionChain,
  type TransactionJournal,
} from "../src/solana/recovery.ts";

const signed: SignedAttempt<string> = {
  signature: "original-signature",
  wire: "original-signed-transaction",
  lastValidBlockHeight: 100,
  operation: "immutable plan",
};
const landed = {
  status: "finalized" as const,
  receipt: { failed: false, signature: signed.signature, amount: 25 },
};
type Receipt = typeof landed.receipt;

function fixture() {
  let lease = "worker-a";
  let pending: typeof signed | null = null;
  let outcome: Settlement<number> | null = null;
  const sends: string[] = [];
  const notes: string[] = [];
  let builds = 0;
  const journal: TransactionJournal<string, number> = {
    async fence(candidate) {
      assert.equal(candidate, lease, "lease lost");
    },
    pending: async () => pending,
    async queue(candidate, transaction) {
      assert.equal(candidate, lease, "lease lost");
      assert.equal(pending, null);
      assert.equal(outcome, null, "step already closed");
      pending = transaction;
    },
    async note(candidate, signature, message) {
      assert.equal(candidate, lease, "lease lost");
      assert.equal(pending?.signature, signature);
      notes.push(message);
    },
    async settle(candidate, signature, settlement) {
      assert.equal(candidate, lease, "lease lost");
      assert.equal(pending?.signature, signature);
      outcome = settlement;
      pending = null;
    },
  };
  const chain: TransactionChain<number, string, Receipt> = {
    prepare: async () => signed,
    async broadcast(wire) {
      assert.equal(pending?.wire, wire);
      sends.push(wire);
      return signed.signature;
    },
    lookup: async () => ({ status: null }),
    finalizedHeight: async () => 99,
    expirationProof: async () => null,
  };

  function run(candidate = lease, allowSending = true) {
    return advanceAutomationStep({
      journal,
      chain,
      lease: candidate,
      allowSending,
      async build() {
        builds++;
        return 1;
      },
      verifyOutcome(receipt, attempt) {
        assert.equal(receipt.signature, attempt.signature);
      },
      verifyEffect: ({ amount }) => amount,
    });
  }

  return {
    run,
    chain,
    journal,
    sends,
    notes,
    snapshot: () => ({ pending, outcome, builds }),
    takeOver: () => {
      lease = "worker-b";
    },
  };
}

test("disabled automation reconciles an existing attempt without preparing or broadcasting", async () => {
  const f = fixture();
  assert.equal(await f.run("worker-a", false), "idle");
  await f.journal.queue("worker-a", signed);
  assert.equal(await f.run("worker-a", false), "reconciling");
  f.chain.lookup = async () => landed;
  assert.equal(await f.run("worker-a", false), "finalized");
  assert.deepEqual(f.sends, []);
  assert.equal(f.snapshot().builds, 0);
});

test("lease loss during signing or lookup stops the old worker from queueing or sending", async () => {
  const f = fixture();
  f.chain.prepare = async () => {
    f.takeOver();
    return signed;
  };
  await assert.rejects(f.run("worker-a"), /lease lost/);
  assert.equal(f.snapshot().pending, null);
  const g = fixture();
  g.chain.lookup = async () => {
    g.takeOver();
    return { status: null };
  };
  await assert.rejects(g.run("worker-a"), /lease lost/);
  assert.equal(g.snapshot().pending, signed);
  assert.deepEqual(g.sends, []);
});

test("restart after queue commits uses the stored signature, including after an ambiguous send", async () => {
  const f = fixture();
  const queue = f.journal.queue;
  f.journal.queue = async (...values) => {
    await queue(...values);
    throw new Error("crash after queue commit");
  };
  await assert.rejects(f.run(), /crash after queue commit/);
  assert.deepEqual(f.sends, []);
  f.takeOver();
  const send = f.chain.broadcast;
  f.chain.broadcast = async (wire) => {
    await send(wire);
    throw new Error("RPC read timeout");
  };
  assert.equal(await f.run(), "send_unknown");
  assert.equal(await f.run(), "send_unknown");
  f.chain.lookup = async () => landed;
  assert.equal(await f.run(), "finalized");
  assert.deepEqual(f.sends, [signed.wire, signed.wire]);
  assert.equal(f.snapshot().builds, 1);
});

test("post-ack local settlement failures recover without another broadcast", async () => {
  const f = fixture();
  assert.equal(await f.run(), "submitted");
  f.chain.lookup = async () => landed;
  const settle = f.journal.settle;
  f.journal.settle = async () => {
    throw new Error("database interrupted");
  };
  await assert.rejects(f.run(), /database interrupted/);
  assert.equal(f.snapshot().pending, signed);
  f.takeOver();
  f.journal.settle = settle;
  assert.equal(await f.run(), "finalized");
  assert.deepEqual(f.sends, [signed.wire]);
  assert.deepEqual(f.snapshot().outcome, { state: "finalized", effect: 25 });
});

test("lease takeover during finalized lookup prevents stale settlement", async () => {
  const f = fixture();
  await f.journal.queue("worker-a", signed);
  f.chain.lookup = async () => {
    f.takeOver();
    return landed;
  };
  await assert.rejects(f.run("worker-a"), /lease lost/);
  assert.equal(f.snapshot().outcome, null);
  assert.equal(await f.run(), "finalized");
});

test("an expired blockhash alone and a mismatched archival receipt cannot close a step", async () => {
  const f = fixture();
  await f.journal.queue("worker-a", signed);
  f.chain.finalizedHeight = async () => 101;
  assert.equal(await f.run(), "reconciling");
  assert.equal(f.snapshot().pending, signed);
  f.chain.expirationProof = async () => ({
    receipt: { failed: true, signature: "another signature", amount: 0 },
  });
  await assert.rejects(f.run(), /another signature/);
  assert.equal(f.snapshot().pending, signed);
  f.chain.expirationProof = async () => ({ expired: true });
  assert.equal(await f.run(), "expired");
  assert.equal(f.snapshot().builds, 0);
  assert.deepEqual(f.sends, []);
});

test("the Solana payout uses verified credit within the cap and leaves enough SOL for rent and the fee", async () => {
  const primary = new Connection("https://primary.example");
  const archival = new Connection("https://archival.example");
  const signer = Keypair.generate();
  const owner = Keypair.generate();
  const recipient = Keypair.generate();
  const reserve = 10_000_000;
  let walletBalance = 50_000_000;
  const rent = 890_880;
  const fee = 5_000;
  primary.getGenesisHash = archival.getGenesisHash = async () =>
    MAINNET_GENESIS_HASH;
  primary.getBalance = async () => walletBalance;
  primary.getMinimumBalanceForRentExemption = async () => rent;
  primary.getMultipleAccountsInfo = async () => [null];
  primary.getLatestBlockhash = async () => ({
    blockhash: Keypair.generate().publicKey.toBase58(),
    lastValidBlockHeight: 100,
  });
  primary.simulateTransaction = async () => ({
    context: { slot: 100 },
    value: { err: null, logs: [] },
  });
  primary.getFeeForMessage = async () => ({
    context: { slot: 100 },
    value: fee,
  });
  const job: AutomationJob = {
    mint: Keypair.generate().publicKey.toBase58(),
    owner: owner.publicKey.toBase58(),
    projectWallet: signer.publicKey.toBase58(),
    legs: [
      {
        type: "wallet",
        address: recipient.publicKey.toBase58(),
        label: "Team",
        bps: 10_000,
      },
    ],
    phase: "payout",
    verifiedSlot: 1,
    minimumClaimLamports: "1000000",
    maximumPayoutLamports: "10000000",
    feeReserveLamports: reserve.toString(),
    creditLamports: "12000000",
  };
  const chain = await createAutomationChain(
    primary,
    archival,
    async () => signer,
  );
  const transaction = await chain.prepare(job);
  assert.ok(transaction);
  const signedTransaction = VersionedTransaction.deserialize(
    Buffer.from(transaction.wire, "base64"),
  );
  const message = TransactionMessage.decompile(signedTransaction.message);
  // Compute unit limit + price, then the transfer.
  assert.equal(message.instructions.length, 3);
  assert.ok(message.instructions[1].programId.equals(ComputeBudgetProgram.programId));
  const transfer = SystemInstruction.decodeTransfer(message.instructions[2]);
  assert.equal(transfer.lamports, 10_000_000n);
  assert.ok(transfer.toPubkey.equals(recipient.publicKey));
  assert.equal(transaction.operation.payoutLamports, "10000000");
  assert.equal(transaction.operation.allocatedLamports, "10000000");

  // When network fees have drained the reserve, the payout tops it up from the allocation
  // instead of stalling: the reserve and the next fee stay in the wallet.
  walletBalance = 10_000_000 + reserve + fee - 1;
  const expectedFee = 5_000 + 600;
  const toppedUp = await chain.prepare(job);
  assert.ok(toppedUp);
  const topped = SystemInstruction.decodeTransfer(
    TransactionMessage.decompile(
      VersionedTransaction.deserialize(Buffer.from(toppedUp.wire, "base64")).message,
    ).instructions[2],
  );
  const gasBefore = BigInt(walletBalance) - 12_000_000n;
  assert.equal(topped.lamports, 10_000_000n - (BigInt(reserve + expectedFee) - gasBefore));
  assert.equal(toppedUp.operation.allocatedLamports, "10000000");
  walletBalance = 50_000_000;
  assert.equal(await chain.prepare({ ...job, creditLamports: "1" }), null);
  // A split below 100% pays the unassigned remainder to the creator, as a manual run keeps it.
  const partial = await chain.prepare({
    ...job,
    legs: [{ type: "wallet", label: "Team", address: recipient.publicKey.toBase58(), bps: 9_999 }],
  });
  assert.ok(partial);
  const paid = TransactionMessage.decompile(
    VersionedTransaction.deserialize(Buffer.from(partial.wire, "base64")).message,
  ).instructions.filter((instruction) => instruction.programId.equals(SystemProgram.programId))
    .map((instruction) => SystemInstruction.decodeTransfer(instruction));
  const team = paid.find(({ toPubkey }) => toPubkey.equals(recipient.publicKey));
  assert.equal(team?.lamports, 9_999_000n);
  const creatorShare = paid.find(({ toPubkey }) => toPubkey.equals(owner.publicKey))?.lamports ??
    BigInt(partial.operation.nextCarry?.[owner.publicKey.toBase58()] ?? "0");
  assert.equal(creatorShare, 1_000n);
});

test("a claim credits only matching finalized Pump fees that reached its project wallet", () => {
  const payer = Keypair.generate();
  const mint = Keypair.generate().publicKey;
  const message = new TransactionMessage({
    payerKey: payer.publicKey,
    recentBlockhash: Keypair.generate().publicKey.toBase58(),
    instructions: [
      new TransactionInstruction({
        keys: [],
        programId: PUMP_PROGRAM_ID,
        data: Buffer.from([1]),
      }),
    ],
  }).compileToV0Message();
  const transaction = new VersionedTransaction(message);
  const unsignedTransactionBase64 = Buffer.from(
    transaction.serialize(),
  ).toString("base64");
  transaction.sign([payer]);
  const signature = bs58.encode(transaction.signatures[0]);
  const event = getPumpProgram(
    new Connection("https://primary.example"),
  ).coder.types.encode("distributeCreatorFeesEvent", {
    timestamp: new BN(0),
    mint,
    bondingCurve: Keypair.generate().publicKey,
    sharingConfig: feeSharingConfigPda(mint),
    admin: Keypair.generate().publicKey,
    shareholders: [{ address: payer.publicKey, shareBps: 10_000 }],
    distributed: new BN(5_000_000),
    quoteMint: NATIVE_MINT,
  });
  const data = Buffer.concat([
    createHash("sha256")
      .update("event:DistributeCreatorFeesEvent")
      .digest()
      .subarray(0, 8),
    event,
  ]);
  const receipt = {
    failed: false,
    transaction: {
      slot: 2,
      transaction: { signatures: [signature], message },
      meta: {
        err: null,
        fee: 5_000,
        preBalances: [50_000_000],
        postBalances: [54_095_000],
        logMessages: [
          `Program ${PUMP_PROGRAM_ID} invoke [1]`,
          `Program data: ${data.toString("base64")}`,
          `Program ${PUMP_PROGRAM_ID} success`,
        ],
      },
    },
  };
  const operation = {
    phase: "claim" as const,
    mint: mint.toBase58(),
    projectWallet: payer.publicKey.toBase58(),
    minimumContextSlot: 1,
    unsignedTransactionBase64,
    payoutLamports: "0",
  };
  const attempt = {
    signature,
    operation,
    lastValidBlockHeight: 100,
    wire: Buffer.from(transaction.serialize()).toString("base64"),
  };
  verifyAutomationOutcome(receipt, attempt);
  assert.deepEqual(verifyAutomationEffect(receipt, operation), {
    lamports: "4100000",
  });
  receipt.transaction.meta.postBalances[0] = 60_000_000;
  assert.deepEqual(verifyAutomationEffect(receipt, operation), {
    lamports: "5000000",
  });
  assert.throws(
    () =>
      verifyAutomationOutcome(receipt, { ...attempt, signature: "different" }),
    /signatures/,
  );
  assert.throws(
    () =>
      verifyAutomationEffect(receipt, {
        ...operation,
        mint: Keypair.generate().publicKey.toBase58(),
      }),
    /No matching spendable SOL/,
  );

  const caller = Keypair.generate();
  const externalMessage = new TransactionMessage({
    payerKey: caller.publicKey,
    recentBlockhash: message.recentBlockhash,
    instructions: [
      new TransactionInstruction({
        keys: [{ pubkey: payer.publicKey, isSigner: false, isWritable: true }],
        programId: PUMP_PROGRAM_ID,
        data: Buffer.from([1]),
      }),
    ],
  }).compileToV0Message();
  const external = new VersionedTransaction(externalMessage);
  external.sign([caller]);
  const externalSignature = bs58.encode(external.signatures[0]);
  const externalReceipt = {
    ...receipt.transaction,
    transaction: { signatures: [externalSignature], message: externalMessage },
    meta: {
      ...receipt.transaction.meta,
      preBalances: [12_000_000, 50_000_000],
      postBalances: [11_995_000, 54_100_000],
    },
  };
  assert.equal(
    verifyAutomationExternalCredit(
      externalReceipt,
      externalSignature,
      operation,
    ),
    4_100_000n,
  );
  assert.equal(
    verifyAutomationExternalCredit(
      { ...externalReceipt, slot: 0 },
      externalSignature,
      operation,
    ),
    0n,
  );
  assert.throws(
    () => verifyAutomationExternalCredit(externalReceipt, signature, operation),
    /signature does not match/,
  );
});
