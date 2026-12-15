import { OnlinePumpSdk, PUMP_SDK } from "@pump-fun/pump-sdk";
import {
  ComputeBudgetProgram,
  type Connection,
  PublicKey,
} from "@solana/web3.js";
import { prepareUnsignedTransaction } from "../solana/unsigned-transaction.ts";
import { inspectPumpProject, requireProjectWallet } from "./project.ts";
import { describePumpAsset } from "./preflight.ts";
import { feeSetupState } from "./setup-state.ts";

export async function planPumpFeeSetup(
  connection: Connection,
  mint: PublicKey,
  creator: PublicKey,
  wallet: PublicKey,
  step: "create" | "lock",
  minContextSlot = 0,
) {
  if (!PublicKey.isOnCurve(wallet.toBytes()) || wallet.equals(mint))
    throw new Error("Invalid project revenue wallet");
  const project = await inspectPumpProject(connection, mint, minContextSlot);
  const setup = feeSetupState(project);
  if (setup.status === "canonical_pool_missing")
    throw new Error(
      "The completed curve has no verified canonical PumpSwap pool",
    );
  if (
    setup.status !== "setup_available" ||
    setup.nextStep !== step ||
    !setup.authority.equals(creator)
  ) {
    throw new Error(
      step === "create"
        ? "Only the current creator of an unconfigured mint can create the fee share"
        : "The signing wallet must control an editable fee share",
    );
  }
  const { config, bondingCurve, decodedPool, quote } = project;
  const quoteAccounts = {
    quoteMint: quote.mint,
    quoteTokenProgram: quote.tokenProgram,
  };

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
    quote: describePumpAsset(quote),
    // The creation instruction initially retains the original fee recipient.
    projectWallet: step === "lock" ? wallet.toBase58() : null,
  };
}

export async function planPumpFeeClaim(
  connection: Connection,
  mint: PublicKey,
  wallet: PublicKey,
  payer: PublicKey,
  pinnedQuote?: {
    mint: string;
    tokenProgram: string;
    decimals: number;
    minContextSlot: number;
  },
) {
  const project = await inspectPumpProject(
    connection,
    mint,
    pinnedQuote?.minContextSlot,
  );
  if (project.phase === "migrating")
    throw new Error(
      "The completed curve has no verified canonical PumpSwap pool",
    );
  requireProjectWallet(project, wallet);
  const quote = describePumpAsset(project.quote);
  if (
    pinnedQuote &&
    (quote.mint !== pinnedQuote.mint ||
      quote.tokenProgram !== pinnedQuote.tokenProgram ||
      quote.decimals !== pinnedQuote.decimals)
  )
    throw new Error("Pump fee claim quote changed since activation");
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
  return { ...plan, quote };
}
