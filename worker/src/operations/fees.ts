import { PublicKey, type Connection } from "@solana/web3.js";
import bs58 from "bs58";
import type { PostgresActivationStore } from "../db/activation.ts";
import type { PostgresFeeLedger, PayoutReservation } from "../db/ledger.ts";
import type { PostgresProjectStore } from "../db/projects.ts";
import { planPayout } from "../payouts/index.ts";
import { planPumpFeeClaim } from "../pump/fees.ts";
import { readPumpFeeReceipt } from "../pump/receipts.ts";
import { prepareUnsignedTransaction } from "../solana/unsigned-transaction.ts";

type Projects = Pick<PostgresProjectStore, "getProjectForReview">;
type Activations = Pick<PostgresActivationStore, "getActivation">;
type Ledger = Pick<PostgresFeeLedger, "recordFinalizedCredit">;

function validSignature(signature: string) {
  return (
    typeof signature === "string" &&
    signature.length >= 64 &&
    signature.length <= 88 &&
    bs58.decodeUnsafe(signature)?.length === 64
  );
}

export function feeOperations(
  connection: Connection,
  projects: Projects,
  activations: Activations,
  ledger: Ledger,
) {
  async function context(mint: PublicKey) {
    const address = mint.toBase58();
    const project = await projects.getProjectForReview(address);
    const activation =
      project &&
      (await activations.getActivation(address, project.ownerWallet));
    if (!project || !activation)
      throw new Error("This Pump.fun project has no active fee flow");
    return {
      project,
      activation,
      wallet: new PublicKey(activation.revenueWallet),
    };
  }

  return {
    async claim(mint: PublicKey, payer: PublicKey) {
      const { project, activation, wallet } = await context(mint);
      if (wallet.equals(payer))
        throw new Error("Use a separate SOL fee payer for claims");
      return planPumpFeeClaim(connection, mint, wallet, payer, {
        mint: project.quoteMint,
        tokenProgram: project.quoteTokenProgram,
        decimals: project.quoteDecimals,
        minContextSlot: activation.verifiedSlot,
      });
    },
    async credit(mint: PublicKey, signature: string) {
      if (!validSignature(signature))
        throw new Error("Invalid Solana transaction signature");
      const { project, activation, wallet } = await context(mint);
      const receipt = await connection.getTransaction(signature, {
        commitment: "finalized",
        maxSupportedTransactionVersion: 0,
      });
      if (
        !receipt?.meta ||
        receipt.meta.err !== null ||
        receipt.transaction.signatures[0] !== signature ||
        !Number.isSafeInteger(receipt.slot) ||
        receipt.slot < activation.verifiedSlot
      )
        throw new Error(
          "A successful finalized fee distribution receipt is required",
        );
      const amount = readPumpFeeReceipt(receipt, mint, wallet, {
        mint: new PublicKey(project.quoteMint),
        tokenProgram: new PublicKey(project.quoteTokenProgram),
      });
      if (amount <= 0n)
        throw new Error("No matching Pump fee credit in this receipt");
      const amountBaseUnits = amount.toString();
      const status = await ledger.recordFinalizedCredit({
        mint: project.mint,
        signature,
        slot: receipt.slot,
        quoteMint: project.quoteMint,
        quoteTokenProgram: project.quoteTokenProgram,
        revenueWallet: wallet.toBase58(),
        amountBaseUnits,
      });
      return { status, amountBaseUnits, slot: receipt.slot };
    },
  };
}

export async function prepareReservedPayout(
  connection: Connection,
  payout: PayoutReservation,
  feePayer: PublicKey,
) {
  const owner = new PublicKey(payout.revenueWallet);
  if (owner.equals(feePayer))
    throw new Error("Use a separate SOL fee payer for payouts");
  if (payout.settledAt) throw new Error("Payout is already settled");
  const plan = payout.compiledPlan;
  if (
    plan.planHash !== payout.compiledHash ||
    plan.projectMint !== payout.mint ||
    plan.quoteMint !== payout.quoteMint ||
    plan.quoteTokenProgram !== payout.quoteTokenProgram ||
    plan.quoteDecimals !== payout.quoteDecimals
  )
    throw new Error("Payout inputs differ from the saved plan");
  const preview = await planPayout(connection, {
    plan,
    revenueWallet: owner,
    feePayer,
    totalBaseUnits: payout.amountBaseUnits,
    minContextSlot: payout.verifiedSlot,
  });
  const unsigned = await prepareUnsignedTransaction(
    connection,
    feePayer,
    preview.instructions,
    preview.minContextSlot,
    preview.requiredSigners,
  );
  return {
    ...unsigned,
    minContextSlot: preview.minContextSlot,
    grossBaseUnits: preview.grossBaseUnits,
    feeBaseUnits: preview.feeBaseUnits,
    netBaseUnits: preview.netBaseUnits,
    payouts: preview.payouts,
  };
}
