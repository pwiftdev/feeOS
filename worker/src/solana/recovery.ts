export interface SignedAttempt<Operation> {
  signature: string;
  wire: string;
  lastValidBlockHeight: number;
  operation: Operation;
}

export type Settlement<Effect> =
  { state: "failed" | "expired" } | { state: "finalized"; effect: Effect };

// A durable journal scoped to one spending lane. Writes must atomically check the lease token.
// queue must reject a second pending attempt, and settle must record its effect in the same commit.
export interface TransactionJournal<Operation, Effect> {
  pending(): Promise<SignedAttempt<Operation> | null>;
  queue(lease: string, attempt: SignedAttempt<Operation>): Promise<void>;
  fence(lease: string): Promise<void>;
  note(lease: string, signature: string, message: string): Promise<void>;
  settle(
    lease: string,
    signature: string,
    settlement: Settlement<Effect>,
  ): Promise<void>;
}

interface Receipt {
  failed: boolean;
}

export interface TransactionChain<
  Build,
  Operation,
  FinalizedReceipt extends Receipt,
> {
  // Prepare may sign but must never broadcast. Recovery submits only journaled bytes.
  prepare(build: Build): Promise<SignedAttempt<Operation> | null>;
  broadcast(wire: string): Promise<string>;
  lookup(signature: string): Promise<{
    status: "processed" | "confirmed" | "finalized" | null;
    receipt?: FinalizedReceipt;
  }>;
  finalizedHeight(): Promise<number>;
  // Prove expiry with independent archival RPCs, or return the original finalized receipt.
  expirationProof(
    attempt: SignedAttempt<Operation>,
  ): Promise<{ receipt?: FinalizedReceipt; expired?: boolean } | null>;
}

export async function reconcileTransactionAttempt<
  Operation,
  FinalizedReceipt extends Receipt,
  Effect,
>(
  attempt: SignedAttempt<Operation>,
  chain: Pick<
    TransactionChain<never, Operation, FinalizedReceipt>,
    "lookup" | "finalizedHeight" | "expirationProof"
  >,
  handlers: {
    note: (message: string) => Promise<void>;
    settle: (settlement: Settlement<Effect>) => Promise<void>;
    verifyEffect: (receipt: FinalizedReceipt, operation: Operation) => Effect;
    broadcast?: () => Promise<void>;
  },
) {
  const { note, settle, verifyEffect, broadcast } = handlers;
  async function finalize(receipt: FinalizedReceipt) {
    if (receipt.failed) return settle({ state: "failed" });
    let effect: Effect;
    try {
      effect = verifyEffect(receipt, attempt.operation);
    } catch {
      return note("The finalized receipt could not be reconciled");
    }
    return settle({ state: "finalized", effect });
  }

  const observed = await chain.lookup(attempt.signature);
  if (observed.receipt) return finalize(observed.receipt);
  if (observed.status === "finalized")
    return note("Waiting for finalized transaction details");
  if ((await chain.finalizedHeight()) <= attempt.lastValidBlockHeight) {
    if (!observed.status) await broadcast?.();
    return;
  }
  if (observed.status)
    return note(
      "Waiting for the observed transaction to finalize or leave the fork",
    );
  const proof = await chain.expirationProof(attempt);
  if (proof?.receipt) return finalize(proof.receipt);
  if (proof?.expired) return settle({ state: "expired" });
  await note("Spending paused until an independent RPC can verify expiry");
}

export function transactionRecovery<
  Build,
  Operation,
  FinalizedReceipt extends Receipt,
  Effect,
>(
  journal: TransactionJournal<Operation, Effect>,
  chain: TransactionChain<Build, Operation, FinalizedReceipt>,
  lease: string,
  verifyEffect: (receipt: FinalizedReceipt, operation: Operation) => Effect,
) {
  const note = (attempt: SignedAttempt<Operation>, message: string) =>
    journal.note(lease, attempt.signature, message);
  const settle = (
    attempt: SignedAttempt<Operation>,
    settlement: Settlement<Effect>,
  ) => journal.settle(lease, attempt.signature, settlement);

  async function broadcast(attempt: SignedAttempt<Operation>) {
    await journal.fence(lease);
    try {
      if ((await chain.broadcast(attempt.wire)) !== attempt.signature)
        throw new Error("Unexpected RPC signature");
    } catch {
      await note(
        attempt,
        "Send outcome unknown. Waiting for the stored signature.",
      );
    }
  }

  async function recover() {
    await journal.fence(lease);
    const attempt = await journal.pending();
    if (!attempt) return;
    return reconcileTransactionAttempt(attempt, chain, {
      note: (message) => note(attempt, message),
      settle: (settlement) => settle(attempt, settlement),
      verifyEffect,
      broadcast: () => broadcast(attempt),
    });
  }

  async function submit(build: Build) {
    await journal.fence(lease);
    if (await journal.pending()) return;
    const attempt = await chain.prepare(build);
    if (!attempt) return;
    await journal.queue(lease, attempt);
    await broadcast(attempt);
  }

  return { recover, submit };
}
