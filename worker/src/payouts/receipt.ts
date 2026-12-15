import {
  PACKET_DATA_SIZE,
  VersionedTransaction,
  type VersionedTransactionResponse,
} from "@solana/web3.js";
import bs58 from "bs58";
import { verifyEd25519Signature } from "../solana/signatures.ts";

interface ExpectedPayoutReceipt {
  signature: string;
  unsignedTransactionBase64: string;
  minContextSlot: number;
}

function readPayoutWire(encoded: string) {
  const maxEncodedLength = Math.ceil(PACKET_DATA_SIZE / 3) * 4;
  if (encoded.length === 0 || encoded.length > maxEncodedLength)
    throw new Error("Payout transaction has an invalid size");
  const wire = Buffer.from(encoded, "base64");
  if (wire.length > PACKET_DATA_SIZE || wire.toString("base64") !== encoded)
    throw new Error("Payout transaction is not canonical base64");
  const transaction = VersionedTransaction.deserialize(wire);
  const message = transaction.message;
  const signers = message.header.numRequiredSignatures;
  if (
    message.version !== 0 ||
    message.addressTableLookups.length !== 0 ||
    message.compiledInstructions.length === 0 ||
    signers < 1 ||
    signers > message.staticAccountKeys.length ||
    !wire.equals(transaction.serialize())
  )
    throw new Error(
      "Payout must be a canonical v0 transaction without address table lookups",
    );
  return transaction;
}

export function readUnsignedPayout(encoded: string) {
  const { message, signatures } = readPayoutWire(encoded);
  if (signatures.some((signature) => signature.some(Boolean)))
    throw new Error(
      "Stored payout must be an unsigned v0 transaction without address table lookups",
    );
  return message;
}

function verifyMessageSignatures(
  expected: ReturnType<typeof readUnsignedPayout>,
  signatures: string[],
  bytes: Buffer,
) {
  const signerCount = expected.header.numRequiredSignatures;
  return (
    signatures.length === signerCount &&
    expected.staticAccountKeys
      .slice(0, signerCount)
      .every((key, index) =>
        verifyEd25519Signature(key, signatures[index], bytes),
      )
  );
}

export function verifySignedPayout(
  unsignedTransactionBase64: string,
  signedTransactionBase64: string,
) {
  const expected = readUnsignedPayout(unsignedTransactionBase64);
  const transaction = readPayoutWire(signedTransactionBase64);
  const expectedBytes = Buffer.from(expected.serialize());
  if (!expectedBytes.equals(transaction.message.serialize()))
    throw new Error(
      "Signed payout message differs from the stored transaction",
    );
  const signatures = transaction.signatures.map((value) => bs58.encode(value));
  if (!verifyMessageSignatures(expected, signatures, expectedBytes))
    throw new Error("The payout is missing valid required signatures");
  return signatures[0];
}

// The receipt must be fetched with finalized commitment. RPC receipts do not encode commitment in the result.
export function verifyPayoutOutcome(
  receipt: VersionedTransactionResponse | null,
  {
    signature,
    unsignedTransactionBase64,
    minContextSlot,
  }: ExpectedPayoutReceipt,
) {
  if (!receipt || !receipt.meta || receipt.meta.err === undefined)
    throw new Error("A finalized payout receipt with status is required");
  if (
    !Number.isSafeInteger(minContextSlot) ||
    minContextSlot < 0 ||
    !Number.isSafeInteger(receipt.slot) ||
    receipt.slot < minContextSlot
  )
    throw new Error("Payout receipt slot is invalid or stale");

  const expected = readUnsignedPayout(unsignedTransactionBase64);
  const { message, signatures } = receipt.transaction;
  const loaded = receipt.meta.loadedAddresses;
  if (
    message.version !== 0 ||
    (receipt.version !== undefined && receipt.version !== 0) ||
    message.addressTableLookups.length !== 0 ||
    loaded?.writable.length ||
    loaded?.readonly.length
  )
    throw new Error("Payout receipt must be v0 without address table lookups");
  const expectedBytes = Buffer.from(expected.serialize());
  if (!expectedBytes.equals(message.serialize()))
    throw new Error(
      "Finalized payout message differs from the stored transaction",
    );

  if (
    signatures[0] !== signature ||
    !verifyMessageSignatures(expected, signatures, expectedBytes)
  )
    throw new Error(
      "Payout receipt signatures do not match the stored transaction",
    );

  return { signature, slot: receipt.slot, failed: receipt.meta.err !== null };
}

export function verifyPayoutReceipt(
  receipt: VersionedTransactionResponse | null,
  expected: ExpectedPayoutReceipt,
) {
  if (!receipt?.meta || receipt.meta.err !== null)
    throw new Error("A successful finalized payout receipt is required");
  const { signature, slot } = verifyPayoutOutcome(receipt, expected);
  return { signature, slot };
}
