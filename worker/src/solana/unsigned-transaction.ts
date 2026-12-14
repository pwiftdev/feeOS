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
  if (transaction.message.header.numRequiredSignatures !== 1)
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
  const { value } = await connection.simulateTransaction(transaction, {
    commitment: "confirmed",
    minContextSlot,
    sigVerify: false,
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
