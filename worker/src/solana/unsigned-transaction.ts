import {
  TransactionMessage,
  VersionedTransaction,
  type Connection,
  type PublicKey,
  type TransactionInstruction,
} from "@solana/web3.js";

export async function prepareUnsignedTransaction(
  connection: Connection,
  payer: PublicKey,
  instructions: TransactionInstruction[],
  minContextSlot: number,
  requiredSigners: readonly PublicKey[] = [payer],
) {
  if (!instructions.length)
    throw new Error("No Solana instructions to prepare");
  const { blockhash, lastValidBlockHeight } =
    await connection.getLatestBlockhash({
      commitment: "confirmed",
      minContextSlot,
    });
  const transaction = new VersionedTransaction(
    new TransactionMessage({
      payerKey: payer,
      recentBlockhash: blockhash,
      instructions,
    }).compileToV0Message(),
  );
  const actualSigners = transaction.message.staticAccountKeys.slice(
    0,
    transaction.message.header.numRequiredSignatures,
  );
  const expectedSigners = new Set(requiredSigners.map((key) => key.toBase58()));
  if (
    actualSigners.length !== expectedSigners.size ||
    actualSigners.some((key) => !expectedSigners.has(key.toBase58()))
  )
    throw new Error("Unsigned plan requires an unexpected signer");
  let bytes: Uint8Array;
  try {
    bytes = transaction.serialize();
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    throw new Error("Solana transaction does not fit in one packet");
  }
  if (bytes.length > 1232)
    throw new Error("Solana transaction does not fit in one packet");
  // The simulation checks what the programs would do. RPC nodes behind a load balancer may not
  // have seen the fresh blockhash yet, so the simulation uses its own; the stored transaction
  // keeps the real one.
  const { value } = await connection.simulateTransaction(transaction, {
    commitment: "confirmed",
    minContextSlot,
    sigVerify: false,
    replaceRecentBlockhash: true,
  });
  if (value.err)
    throw new Error(
      `Solana transaction simulation failed: ${JSON.stringify(value.err)}`,
    );
  return {
    unsignedTransactionBase64: Buffer.from(bytes).toString("base64"),
    lastValidBlockHeight,
  };
}
