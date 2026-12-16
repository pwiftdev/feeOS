import {
  reconcileTransactionAttempt,
  type SignedAttempt,
  type TransactionChain,
  type TransactionJournal,
} from "../solana/recovery.ts";

export type AutomationStepResult =
  | "idle"
  | "reconciling"
  | "submitted"
  | "send_unknown"
  | "finalized"
  | "failed"
  | "expired";

interface AutomationStepOptions<Build, Operation, Receipt, Effect> {
  // Scope the journal to an immutable run step. Queue must reject closed steps
  // and active attempts. Settle must atomically record the result and effects.
  journal: TransactionJournal<Operation, Effect>;
  chain: TransactionChain<Build, Operation, Receipt & { failed: boolean }>;
  lease: string;
  build: () => Promise<Build | null>;
  verifyOutcome: (
    receipt: Receipt & { failed: boolean },
    attempt: SignedAttempt<Operation>,
  ) => void;
  verifyEffect: (
    receipt: Receipt & { failed: boolean },
    operation: Operation,
  ) => Effect;
  allowSending?: boolean;
}

export async function advanceAutomationStep<Build, Operation, Receipt, Effect>({
  journal,
  chain,
  lease,
  build,
  verifyOutcome,
  verifyEffect,
  allowSending = false,
}: AutomationStepOptions<
  Build,
  Operation,
  Receipt,
  Effect
>): Promise<AutomationStepResult> {
  await journal.fence(lease);
  let pending = await journal.pending();

  if (!pending) {
    if (!allowSending) return "idle";
    const next = await build();
    if (next === null) return "idle";
    await journal.fence(lease);
    pending = await chain.prepare(next);
    if (!pending) return "idle";
    await journal.queue(lease, pending);
  }

  const attempt = pending;
  let result: AutomationStepResult = "reconciling";
  const note = (message: string) =>
    journal.note(lease, attempt.signature, message);

  // A closed attempt stops this step. The worker must not advance a run after
  // failure or expiry, or replace its signature from this function.
  const verifiedChain = {
    async lookup(signature: string) {
      const observed = await chain.lookup(signature);
      if (observed.receipt) verifyOutcome(observed.receipt, attempt);
      return observed;
    },
    finalizedHeight: chain.finalizedHeight,
    async expirationProof() {
      const proof = await chain.expirationProof(attempt);
      if (proof?.receipt) verifyOutcome(proof.receipt, attempt);
      return proof;
    },
  };
  await reconcileTransactionAttempt(attempt, verifiedChain, {
    note,
    verifyEffect,
    async settle(settlement) {
      await journal.settle(lease, attempt.signature, settlement);
      result = settlement.state;
    },
    broadcast: allowSending
      ? async () => {
          await journal.fence(lease);
          try {
            if ((await chain.broadcast(attempt.wire)) !== attempt.signature)
              throw new Error("Unexpected RPC signature");
          } catch {
            await note(
              "Send outcome unknown. Waiting for the stored signature.",
            );
            result = "send_unknown";
            return;
          }
          result = "submitted";
        }
      : undefined,
  });

  return result;
}
