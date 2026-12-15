import {
  getAssociatedTokenAddressSync,
  NATIVE_MINT,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { PublicKey, type Connection } from "@solana/web3.js";
import { planPayout } from "../payouts/index.ts";
import { isEd25519WalletKey } from "../solana/signatures.ts";
import {
  allocateFeeProfile,
  type FeeProfile,
  type FeeStrategyPlan,
} from "../workflows/fee-profile.ts";
import {
  BASIS_POINTS,
  checkedAsset,
  checkedRecipients,
  makeCompiledPlan,
} from "../workflows/plan.ts";

interface TreasuryInput {
  profile: Pick<FeeProfile, "mint" | "treasuryWallet">;
  plan: FeeStrategyPlan;
  revenueWallet: PublicKey;
  feePayer: PublicKey;
  totalBaseUnits: string | bigint;
  minContextSlot?: number;
}

function assetAccount(
  wallet: PublicKey,
  mint: PublicKey,
  tokenProgram: PublicKey,
  decimals: number,
) {
  const account = mint.equals(NATIVE_MINT)
    ? wallet
    : getAssociatedTokenAddressSync(mint, wallet, false, tokenProgram);
  return {
    wallet: wallet.toBase58(),
    account: account.toBase58(),
    mint: mint.toBase58(),
    tokenProgram: tokenProgram.toBase58(),
    decimals,
  };
}

export async function planFeeTreasury(
  connection: Connection,
  {
    profile,
    plan,
    revenueWallet,
    feePayer,
    totalBaseUnits,
    minContextSlot,
  }: TreasuryInput,
) {
  const budget = allocateFeeProfile(plan, totalBaseUnits);
  const treasury = budget.legs.treasury;
  if (
    profile.mint !== plan.projectMint ||
    profile.treasuryWallet !== treasury.destinationWallet
  )
    throw new Error(
      "$FEE treasury inputs differ from the configured mint or treasury wallet",
    );
  if (revenueWallet.equals(feePayer))
    throw new Error("Use a separate SOL fee payer for $FEE treasury payouts");
  const destinationWallet = new PublicKey(treasury.destinationWallet);
  if (![revenueWallet, feePayer, destinationWallet].every(isEd25519WalletKey))
    throw new Error(
      "$FEE treasury payout requires valid signer and treasury wallets",
    );
  if (
    minContextSlot !== undefined &&
    (!Number.isSafeInteger(minContextSlot) || minContextSlot < 0)
  )
    throw new Error("$FEE treasury minimum context slot is invalid");

  const asset = checkedAsset(plan);
  const recipients = checkedRecipients(
    [{ address: treasury.destinationWallet, basisPoints: BASIS_POINTS }],
    asset,
    revenueWallet.toBase58(),
  );
  const output = {
    strategyId: budget.strategyId,
    planHash: budget.planHash,
    basisPoints: treasury.basisPoints,
    quoteBudgetBaseUnits: treasury.quoteBudgetBaseUnits,
    feePayer: feePayer.toBase58(),
    source: assetAccount(
      revenueWallet,
      new PublicKey(budget.quoteMint),
      new PublicKey(budget.quoteTokenProgram),
      budget.quoteDecimals,
    ),
    destination: assetAccount(
      destinationWallet,
      new PublicKey(treasury.destinationMint),
      TOKEN_PROGRAM_ID,
      6,
    ),
  };
  if (treasury.quoteBudgetBaseUnits === "0")
    return { ...output, kind: "no_transfer" } as const;
  if (treasury.action === "swap_to_usdc")
    return { ...output, kind: "swap_required" } as const;
  const payout = await planPayout(connection, {
    plan: makeCompiledPlan(asset, recipients),
    revenueWallet,
    feePayer,
    totalBaseUnits: treasury.quoteBudgetBaseUnits,
    minContextSlot,
    expectedTransferFee: null,
  });
  return { ...output, kind: "transfer_usdc", payout } as const;
}
