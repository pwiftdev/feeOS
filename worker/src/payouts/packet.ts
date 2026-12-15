import {
  PACKET_DATA_SIZE,
  PublicKey,
  TransactionMessage,
  VersionedTransaction,
  type TransactionInstruction,
} from "@solana/web3.js";

export function validatePayoutPacket(
  payer: PublicKey,
  owner: PublicKey,
  instructions: TransactionInstruction[],
) {
  const message = new TransactionMessage({
    payerKey: payer,
    recentBlockhash: PublicKey.default.toBase58(),
    instructions,
  }).compileToV0Message();
  const expected = payer.equals(owner) ? [payer] : [payer, owner];
  const requiredSigners = message.staticAccountKeys.slice(
    0,
    message.header.numRequiredSignatures,
  );
  if (
    requiredSigners.length !== expected.length ||
    requiredSigners.some((key, index) => !key.equals(expected[index]))
  ) {
    throw new Error("Payout instructions require an unexpected signer");
  }
  let packetBytes: number;
  try {
    packetBytes = new VersionedTransaction(message).serialize().length;
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    throw new Error("Atomic payout does not fit in one Solana packet");
  }
  if (packetBytes > PACKET_DATA_SIZE)
    throw new Error("Atomic payout does not fit in one Solana packet");
  return { requiredSigners, packetBytes };
}
