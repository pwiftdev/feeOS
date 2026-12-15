import type { Connection, VersionedTransactionResponse } from "@solana/web3.js";
import type { PostgresFeeLedger } from "../db/ledger.ts";
import type {
  PostgresPayoutAttempts,
  SignedPayoutInput,
} from "../db/payout-attempts.ts";
import { makeSolanaTransactionChain } from "../solana/chain.ts";
import { reconcileTransactionAttempt } from "../solana/recovery.ts";
import { verifyPayoutOutcome, verifyPayoutReceipt } from "./receipt.ts";

type AttemptStore = Pick<
  PostgresPayoutAttempts,
  "get" | "registerSigned" | "note" | "finish"
>;
type PayoutLedger = Pick<PostgresFeeLedger, "settleFinalizedPayout">;

interface DeliveryOptions {
  attempts: AttemptStore;
  ledger: PayoutLedger;
  primary: Connection;
  secondary: Connection;
}

export async function createPayoutDelivery({
  attempts,
  ledger,
  primary,
  secondary,
}: DeliveryOptions) {
  const chain = await makeSolanaTransactionChain<never, undefined>(
    primary,
    secondary,
    async () => null,
  );
  return {
    registerSigned: (input: SignedPayoutInput) =>
      attempts.registerSigned(input),
    async reconcile({
      mint,
      payoutId,
      broadcast = false,
    }: {
      mint: string;
      payoutId: string;
      broadcast?: boolean;
    }) {
      const current = await attempts.get(mint, payoutId);
      if (!current || current.status !== "signed") return current;
      const {
        signature,
        signedTransactionBase64,
        unsignedTransactionBase64,
        minContextSlot,
      } = current;
      if (!signature || !signedTransactionBase64)
        throw new Error(
          "Stored payout attempt is missing its signed transaction",
        );

      const key = { mint, payoutId, attemptId: current.id, signature };
      const expected = { signature, unsignedTransactionBase64, minContextSlot };
      const signed = {
        signature,
        wire: signedTransactionBase64,
        lastValidBlockHeight: current.lastValidBlockHeight,
        operation: undefined,
      };
      const note = (message: string) =>
        attempts.note({ ...key, note: message });
      function verifyFailure(receipt?: {
        failed: boolean;
        transaction: VersionedTransactionResponse;
      }) {
        if (
          receipt?.failed &&
          !verifyPayoutOutcome(receipt.transaction, expected).failed
        )
          throw new Error("Finalized payout returned conflicting status");
      }

      await reconcileTransactionAttempt(
        signed,
        {
          async lookup(transactionSignature) {
            const observed = await chain.lookup(transactionSignature);
            verifyFailure(observed.receipt);
            return observed;
          },
          finalizedHeight: chain.finalizedHeight,
          async expirationProof(attempt) {
            const proof = await chain.expirationProof(attempt);
            verifyFailure(proof?.receipt);
            return proof;
          },
        },
        {
          note,
          verifyEffect: ({ transaction }) =>
            verifyPayoutReceipt(transaction, expected),
          async settle(result) {
            if (result.state === "finalized") {
              const latest = await attempts.get(mint, payoutId, current.id);
              if (latest?.status !== "signed" && latest?.status !== "finalized")
                throw new Error(
                  "Finalized payout conflicts with a closed attempt",
                );
              await ledger.settleFinalizedPayout({
                mint,
                payoutId,
                ...result.effect,
              });
            } else {
              await attempts.finish({ ...key, status: result.state });
            }
          },
          broadcast: broadcast
            ? async () => {
                const latest = await attempts.get(mint, payoutId, current.id);
                if (
                  latest?.status !== "signed" ||
                  latest.signature !== signature
                )
                  return;
                try {
                  if ((await chain.broadcast(signed.wire)) !== signature)
                    throw new Error("Unexpected RPC signature");
                } catch {
                  await note(
                    "Send outcome unknown. Waiting for the stored signature.",
                  );
                }
              }
            : undefined,
        },
      );
      return attempts.get(mint, payoutId, current.id);
    },
  };
}
