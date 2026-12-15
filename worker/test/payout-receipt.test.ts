import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedWithFeeInstruction,
  getAssociatedTokenAddressSync,
  TOKEN_2022_PROGRAM_ID,
} from "@solana/spl-token";
import {
  Keypair,
  MessageV0,
  SystemProgram,
  TransactionMessage,
  VersionedTransaction,
  type TransactionInstruction,
  type VersionedTransactionResponse,
} from "@solana/web3.js";
import bs58 from "bs58";
import { verifyPayoutReceipt } from "../src/payouts/receipt.ts";

const payer = Keypair.generate();
const owner = Keypair.generate();
const recipient = Keypair.generate().publicKey;
const quoteMint = Keypair.generate().publicKey;
const blockhash = Keypair.generate().publicKey.toBase58();
const transfer = SystemProgram.transfer({
  fromPubkey: payer.publicKey,
  toPubkey: recipient,
  lamports: 100n,
});

function fixture(
  instructions: TransactionInstruction[] = [transfer],
  signers = [payer],
  recentBlockhash = blockhash,
) {
  const message = new TransactionMessage({
    payerKey: payer.publicKey,
    recentBlockhash,
    instructions,
  }).compileToV0Message();
  const transaction = new VersionedTransaction(message);
  const unsignedTransactionBase64 = Buffer.from(
    transaction.serialize(),
  ).toString("base64");
  transaction.sign(signers);
  const signatures = transaction.signatures.map((value) => bs58.encode(value));
  const receipt: VersionedTransactionResponse = {
    slot: 101,
    version: 0,
    meta: {
      err: null,
      fee: 5_000,
      preBalances: [],
      postBalances: [],
    },
    transaction: { message, signatures },
  };
  const expected = {
    unsignedTransactionBase64,
    signature: signatures[0],
    minContextSlot: 100,
  };
  return { receipt, expected, transaction };
}

function tokenInstructions(fee: bigint) {
  const ata = (wallet: typeof recipient) =>
    getAssociatedTokenAddressSync(
      quoteMint,
      wallet,
      false,
      TOKEN_2022_PROGRAM_ID,
    );
  return [
    createAssociatedTokenAccountIdempotentInstruction(
      payer.publicKey,
      ata(recipient),
      recipient,
      quoteMint,
      TOKEN_2022_PROGRAM_ID,
    ),
    createTransferCheckedWithFeeInstruction(
      ata(owner.publicKey),
      quoteMint,
      ata(recipient),
      owner.publicKey,
      1_000n,
      6,
      fee,
    ),
  ];
}

test("verifies the exact finalized SOL payout message", () => {
  const { receipt, expected } = fixture();
  assert.deepEqual(verifyPayoutReceipt(receipt, expected), {
    signature: expected.signature,
    slot: receipt.slot,
  });
});

test("a Token-2022 payout binds the gross amount, checked fee and both signers", () => {
  const { receipt, expected } = fixture(tokenInstructions(25n), [payer, owner]);
  assert.equal(
    verifyPayoutReceipt(receipt, expected).signature,
    expected.signature,
  );

  const substituted = fixture(tokenInstructions(30n), [payer, owner]);
  assert.throws(
    () =>
      verifyPayoutReceipt(substituted.receipt, {
        ...expected,
        signature: substituted.expected.signature,
      }),
    /message differs/,
  );
  const [signature] = receipt.transaction.signatures;
  for (const signatures of [[signature], [signature, signature]]) {
    const invalid = {
      ...receipt,
      transaction: { ...receipt.transaction, signatures },
    };
    assert.throws(
      () => verifyPayoutReceipt(invalid, expected),
      /receipt signatures/,
    );
  }
});

test("rejects a re-signed message replacement that adds an instruction or changes blockhash", () => {
  const { expected } = fixture();
  const substituted = [
    fixture([transfer, transfer]),
    fixture([transfer], [payer], Keypair.generate().publicKey.toBase58()),
  ];
  for (const { receipt, expected: other } of substituted) {
    assert.throws(
      () =>
        verifyPayoutReceipt(receipt, {
          ...expected,
          signature: other.signature,
        }),
      /message differs/,
    );
  }
});

test("rejects missing receipts, failed results and invalid or stale slots", () => {
  const { receipt, expected } = fixture();
  for (const invalid of [
    null,
    { ...receipt, meta: null },
    {
      ...receipt,
      meta: {
        ...receipt.meta!,
        err: { InstructionError: [0, "InsufficientFunds"] },
      },
    },
  ]) {
    assert.throws(
      () => verifyPayoutReceipt(invalid, expected),
      /successful finalized/,
    );
  }
  for (const slot of [99, -1, 100.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(
      () => verifyPayoutReceipt({ ...receipt, slot }, expected),
      /invalid or stale/,
    );
  }
});

test("rejects payout receipts with unexpected transaction identity or lookup addresses", () => {
  const { receipt, expected } = fixture();
  assert.throws(
    () =>
      verifyPayoutReceipt(receipt, {
        ...expected,
        signature: fixture([transfer, transfer]).expected.signature,
      }),
    /receipt signatures/,
  );
  assert.throws(
    () =>
      verifyPayoutReceipt(
        {
          ...receipt,
          meta: {
            ...receipt.meta!,
            loadedAddresses: { readonly: [quoteMint], writable: [] },
          },
        },
        expected,
      ),
    /without address table lookups/,
  );
  const exact = receipt.transaction.message;
  assert(exact.version === 0);
  const withLookup = new MessageV0({
    ...exact,
    addressTableLookups: [
      { accountKey: quoteMint, writableIndexes: [0], readonlyIndexes: [] },
    ],
  });
  assert.throws(
    () =>
      verifyPayoutReceipt(
        {
          ...receipt,
          transaction: { ...receipt.transaction, message: withLookup },
        },
        expected,
      ),
    /without address table lookups/,
  );
});

test("rejects signed, noncanonical and oversize payout intent bytes", () => {
  const { receipt, expected, transaction } = fixture();
  const signed = Buffer.from(transaction.serialize()).toString("base64");
  assert.throws(
    () =>
      verifyPayoutReceipt(receipt, {
        ...expected,
        unsignedTransactionBase64: signed,
      }),
    /unsigned v0/,
  );
  const wire = Buffer.from(expected.unsignedTransactionBase64, "base64");
  const trailing = Buffer.concat([wire, Buffer.from([0])]).toString("base64");
  assert.throws(
    () =>
      verifyPayoutReceipt(receipt, {
        ...expected,
        unsignedTransactionBase64: trailing,
      }),
    /canonical v0/,
  );
  assert.throws(
    () =>
      verifyPayoutReceipt(receipt, {
        ...expected,
        unsignedTransactionBase64:
          expected.unsignedTransactionBase64.slice(0, -1) + " ",
      }),
    /canonical base64/,
  );
  assert.throws(
    () =>
      verifyPayoutReceipt(receipt, {
        ...expected,
        unsignedTransactionBase64: "A".repeat(4_000),
      }),
    /invalid size/,
  );
});
