import type { Connection, VersionedTransactionResponse } from "@solana/web3.js";
import type { SignedAttempt, TransactionChain } from "./recovery.ts";

export const MAINNET_GENESIS_HASH =
  "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";

type FinalizedReceipt = {
  failed: boolean;
  transaction: VersionedTransactionResponse;
};

async function lookup(connection: Connection, signature: string) {
  const {
    value: [entry],
  } = await connection.getSignatureStatuses([signature], {
    searchTransactionHistory: true,
  });
  const status = entry
    ? (entry.confirmationStatus ??
      (entry.confirmations === null ? "finalized" : "processed"))
    : null;
  if (status && status !== "finalized") return { status };
  const transaction = await connection.getTransaction(signature, {
    commitment: "finalized",
    maxSupportedTransactionVersion: 0,
  });
  if (transaction && !transaction.meta) return { status: "finalized" as const };
  const receipt = transaction?.meta
    ? { failed: !!transaction.meta.err, transaction }
    : undefined;
  return { status, receipt };
}

export async function makeSolanaTransactionChain<Build, Operation>(
  primary: Connection,
  secondary: Connection,
  prepare: (build: Build) => Promise<SignedAttempt<Operation> | null>,
): Promise<TransactionChain<Build, Operation, FinalizedReceipt>> {
  if (
    new URL(primary.rpcEndpoint).hostname ===
    new URL(secondary.rpcEndpoint).hostname
  )
    throw new Error("Recovery requires an independent archival RPC provider");
  const genesis = await Promise.all([
    primary.getGenesisHash(),
    secondary.getGenesisHash(),
  ]);
  if (genesis.some((hash) => hash !== MAINNET_GENESIS_HASH))
    throw new Error("Recovery RPCs must both be Solana mainnet");
  return {
    prepare,
    lookup: (signature) => lookup(primary, signature),
    finalizedHeight: () => primary.getBlockHeight("finalized"),
    broadcast: (wire) =>
      primary.sendRawTransaction(Buffer.from(wire, "base64"), {
        maxRetries: 0,
        skipPreflight: false,
        preflightCommitment: "confirmed",
      }),
    async expirationProof(attempt) {
      const heights = await Promise.all([
        primary.getBlockHeight("finalized"),
        secondary.getBlockHeight("finalized"),
      ]);
      if (heights.some((height) => height <= attempt.lastValidBlockHeight))
        return null;
      const [a, b] = await Promise.all([
        lookup(primary, attempt.signature),
        lookup(secondary, attempt.signature),
      ]);
      if (a.receipt && b.receipt && a.receipt.failed !== b.receipt.failed)
        throw new Error("RPC providers disagree on the finalized receipt");
      const receipt = a.receipt ?? b.receipt;
      if (receipt) return { receipt };
      return { expired: !a.status && !b.status };
    },
  };
}
