import { readFile } from "node:fs/promises";
import { databasePool } from "../src/api/database-config.ts";
import { needAddress } from "../src/api/http.ts";
import { walletRecoveryMessage } from "../src/activation/service.ts";
import { PostgresActivationStore } from "../src/db/activation.ts";
import { PostgresFeeLedger } from "../src/db/ledger.ts";
import { PostgresPayoutAttempts } from "../src/db/payout-attempts.ts";
import { PostgresProjectStore } from "../src/db/projects.ts";
import {
  feeOperations,
  prepareReservedPayout,
} from "../src/operations/fees.ts";
import { readPayoutLimit } from "../src/operations/policy.ts";
import { createPayoutDelivery } from "../src/payouts/delivery.ts";
import { connectToSolanaMainnet } from "../src/solana/connection.ts";

function setting(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} in the operator environment`);
  return value;
}

async function run(args: string[]) {
  const [command, mint, ...input] = args;
  const address = needAddress(mint).toBase58();
  if (command === "wallet-message" && input.length === 2) {
    return walletRecoveryMessage(
      address,
      needAddress(input[0]).toBase58(),
      needAddress(input[1]).toBase58(),
    );
  }
  if (
    ![
      "status",
      "claim",
      "credit",
      "prepare",
      "register",
      "reconcile",
      "broadcast",
    ].includes(command)
  )
    throw new Error(
      "Use wallet-message, status, claim, credit, prepare, register, reconcile, or broadcast",
    );

  const firstPartyMint = process.env.FEEOS_FIRST_PARTY_MINT;
  if (firstPartyMint === address)
    throw new Error("Use the dedicated $FEE strategy path for this mint");

  const pool = databasePool(
    setting("DATABASE_URL"),
    process.env.FEEOS_DATABASE_CA,
    !!process.env.DYNO || process.env.NODE_ENV === "production",
  );
  try {
    const ledger = new PostgresFeeLedger(pool);
    const attempts = new PostgresPayoutAttempts(pool);
    if (command === "status" && input.length === 0) {
      const [balance, unresolved] = await Promise.all([
        ledger.getBalance(address),
        ledger.getUnresolvedPayout(address),
      ]);
      if (!balance)
        throw new Error("This Pump.fun project has no active fee flow");
      const latest = unresolved
        ? await attempts.get(address, unresolved.id)
        : null;
      return {
        balance,
        payout: unresolved && {
          id: unresolved.id,
          amountBaseUnits: unresolved.amountBaseUnits,
        },
        attempt: latest && {
          id: latest.id,
          status: latest.status,
          signature: latest.signature,
        },
      };
    }
    if (command === "register" && input.length === 3) {
      const { signedTransactionBase64 } = JSON.parse(
        await readFile(input[2], "utf8"),
      );
      if (typeof signedTransactionBase64 !== "string")
        throw new Error("Provide a JSON file with signedTransactionBase64");
      const attempt = await attempts.registerSigned({
        mint: address,
        payoutId: input[0],
        attemptId: input[1],
        signedTransactionBase64,
      });
      return attemptSummary(attempt);
    }

    if (
      (command === "reconcile" || command === "broadcast") &&
      input.length === 1
    ) {
      if (command === "broadcast") {
        if (process.env.FEEOS_ENABLE_PAYOUT_SEND !== "1")
          throw new Error("Payout sending is disabled");
        const payout = await ledger.getPayout(address, input[0]);
        const limits = readPayoutLimit(
          process.env.FEEOS_PAYOUT_LIMITS,
          address,
        );
        if (
          !payout ||
          BigInt(payout.amountBaseUnits) > BigInt(limits.maximumBaseUnits)
        )
          throw new Error(
            "Payout exceeds the current spending cap or does not exist",
          );
      }
      const [primary, secondary] = await Promise.all([
        connectToSolanaMainnet(setting("FEEOS_SOLANA_RPC_URL")),
        connectToSolanaMainnet(setting("FEEOS_SOLANA_ARCHIVE_RPC_URL")),
      ]);
      const delivery = await createPayoutDelivery({
        attempts,
        ledger,
        primary,
        secondary,
      });
      const attempt = await delivery.reconcile({
        mint: address,
        payoutId: input[0],
        broadcast: command === "broadcast",
      });
      return attempt ? attemptSummary(attempt) : null;
    }

    const connection = await connectToSolanaMainnet(
      setting("FEEOS_SOLANA_RPC_URL"),
    );
    const fees = feeOperations(
      connection,
      new PostgresProjectStore(pool),
      new PostgresActivationStore(pool),
      ledger,
    );
    if (command === "claim" && input.length === 0) {
      return fees.claim(
        needAddress(address),
        needAddress(setting("FEEOS_PAYOUT_FEE_PAYER")),
      );
    }
    if (command === "credit" && input.length === 1)
      return fees.credit(needAddress(address), input[0]);

    if (command === "prepare" && input.length === 1) {
      const feePayer = needAddress(setting("FEEOS_PAYOUT_FEE_PAYER"));
      const limits = readPayoutLimit(process.env.FEEOS_PAYOUT_LIMITS, address);
      const reservation = await ledger.reservePayout({
        mint: address,
        requestId: input[0],
        ...limits,
      });
      if (reservation.status === "below_minimum") return reservation;
      const payout = reservation.payout;
      const existing = await attempts.get(address, payout.id);
      if (
        existing &&
        ["prepared", "signed", "finalized"].includes(existing.status)
      ) {
        return {
          status: reservation.status,
          payoutId: payout.id,
          attemptId: existing.id,
          ...unsignedArtifact(existing),
        };
      }
      const prepared = await prepareReservedPayout(
        connection,
        payout,
        feePayer,
      );
      const stored = await attempts.prepare({
        mint: address,
        payoutId: payout.id,
        ...prepared,
      });
      return {
        status: reservation.status,
        payoutId: payout.id,
        attemptId: stored.id,
        ...unsignedArtifact(stored),
        ...(stored.unsignedTransactionBase64 ===
        prepared.unsignedTransactionBase64
          ? {
              preview: {
                grossBaseUnits: prepared.grossBaseUnits,
                feeBaseUnits: prepared.feeBaseUnits,
                netBaseUnits: prepared.netBaseUnits,
                payouts: prepared.payouts,
              },
            }
          : {}),
      };
    }

    throw new Error("Invalid fee operations arguments");
  } finally {
    await pool.end();
  }
}

function unsignedArtifact(
  attempt: Awaited<ReturnType<PostgresPayoutAttempts["prepare"]>>,
) {
  return {
    attemptStatus: attempt.status,
    unsignedTransactionBase64:
      attempt.status === "prepared" ? attempt.unsignedTransactionBase64 : null,
    lastValidBlockHeight: attempt.lastValidBlockHeight,
    minContextSlot: attempt.minContextSlot,
  };
}

function attemptSummary(
  attempt: Awaited<ReturnType<PostgresPayoutAttempts["prepare"]>>,
) {
  const { id, mint, payoutId, status, signature, lastNote } = attempt;
  return { id, mint, payoutId, status, signature, lastNote };
}

try {
  const output = await run(process.argv.slice(2));
  console.log(
    typeof output === "string" ? output : JSON.stringify(output, null, 2),
  );
} catch (error) {
  console.error(
    error instanceof Error ? error.message : "Fee operation failed",
  );
  process.exitCode = 1;
}
