import { OnlinePumpSdk, PUMP_SDK } from "@pump-fun/pump-sdk";
import {
  ComputeBudgetProgram,
  type Connection,
  PublicKey,
} from "@solana/web3.js";
import { prepareUnsignedTransaction } from "../solana/unsigned-transaction.ts";
import {
  inspectPumpProject,
  requireProjectWallet,
  type PumpProject,
} from "./project.ts";

function assetForPlan(quote: PumpProject["quote"]) {
  return {
    mint: quote.mint.toBase58(),
    tokenProgram: quote.tokenProgram.toBase58(),
    decimals: quote.decimals,
  };
}

export async function planPumpFeeSetup(
  connection: Connection,
  mint: PublicKey,
  creator: PublicKey,
  wallet: PublicKey,
  step: "create" | "lock",
) {
  if (!PublicKey.isOnCurve(wallet.toBytes()) || wallet.equals(mint))
    throw new Error("Invalid project revenue wallet");
  const project = await inspectPumpProject(connection, mint);
  if (project.phase === "migrating")
    throw new Error("Wait for the PumpSwap pool to finish migrating");
  const { config, bondingCurve, decodedPool, quote } = project;
  const quoteAccounts = {
    quoteMint: quote.mint,
    quoteTokenProgram: quote.tokenProgram,
  };
  if (step === "create") {
    if (
      config ||
      !bondingCurve.creator.equals(creator) ||
      (decodedPool && !decodedPool.coinCreator.equals(creator))
    ) {
      throw new Error(
        "Only the current creator of an unconfigured mint can create the fee share",
      );
    }
  } else if (
    step !== "lock" ||
    !config ||
    config.adminRevoked ||
    !config.admin.equals(creator)
  ) {
    throw new Error("The signing wallet must control an editable fee share");
  }

  const instructions = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: 550_000 }),
  ];
  if (!bondingCurve.creatorFee.isZero()) {
    instructions.push(
      await PUMP_SDK.sweepCreatorFeeInstruction({
        payer: creator,
        mint,
        creator: bondingCurve.creator,
        ...quoteAccounts,
      }),
    );
  }
  if (decodedPool && !decodedPool.creatorFees.isZero()) {
    instructions.push(
      await PUMP_SDK.sweepPoolCreatorFeeInstruction({
        payer: creator,
        mint,
        coinCreator: decodedPool.coinCreator,
        ...quoteAccounts,
      }),
    );
  }

  if (!config) {
    instructions.push(
      await PUMP_SDK.createFeeSharingConfig({
        creator,
        mint,
        pool: decodedPool ? project.pool : null,
      }),
    );
  } else {
    instructions.push(
      await PUMP_SDK.updateFeeSharesV2({
        authority: creator,
        mint,
        bondingCurveComplete: bondingCurve.complete,
        ...quoteAccounts,
        currentShareholders: config.shareholders.map(({ address }) => address),
        newShareholders: [{ address: wallet, shareBps: 10_000 }],
      }),
    );
  }
  return {
    ...(await prepareUnsignedTransaction(
      connection,
      creator,
      instructions,
      project.slot,
    )),
    step,
    irreversible: step === "lock",
    quote: assetForPlan(quote),
    // The creation instruction initially retains the original fee recipient.
    projectWallet: step === "lock" ? wallet.toBase58() : null,
  };
}

export async function planPumpFeeClaim(
  connection: Connection,
  mint: PublicKey,
  wallet: PublicKey,
  payer: PublicKey,
) {
  const project = await inspectPumpProject(connection, mint);
  if (project.phase === "migrating")
    throw new Error("Wait for the PumpSwap pool to finish migrating");
  requireProjectWallet(project, wallet);
  const { instructions, isGraduated } = await new OnlinePumpSdk(
    connection,
  ).buildDistributeCreatorFeesInstructions(mint, {
    payer,
    quoteMint: project.quote.mint,
    quoteTokenProgram: project.quote.tokenProgram,
  });
  if (isGraduated !== (project.phase === "pumpswap"))
    throw new Error("PumpSwap migration changed while preparing the claim");
  const plan = await prepareUnsignedTransaction(
    connection,
    payer,
    [
      ComputeBudgetProgram.setComputeUnitLimit({ units: 550_000 }),
      ...instructions,
    ],
    project.slot,
  );
  return { ...plan, quote: assetForPlan(project.quote) };
}
