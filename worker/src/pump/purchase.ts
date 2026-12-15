import { createHash } from "node:crypto";
import BN from "bn.js";
import {
  buyBaseInput,
  buyQuoteInput,
  GLOBAL_CONFIG_PDA,
  POOL_ACCOUNT_NEW_SIZE,
  PUMP_AMM_EVENT_AUTHORITY_PDA,
  PUMP_AMM_FEE_CONFIG_PDA,
  PUMP_AMM_PROGRAM_ID,
  PUMP_AMM_SDK,
  PUMP_FEE_PROGRAM_ID,
  userVolumeAccumulatorPda,
  type SwapSolanaState,
} from "@pump-fun/pump-swap-sdk";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createBurnCheckedInstruction,
  createSyncNativeInstruction,
  getAssociatedTokenAddressSync,
  getTransferFeeConfig,
  MintLayout,
  NATIVE_MINT,
  NATIVE_MINT_2022,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  unpackMint,
} from "@solana/spl-token";
import {
  PublicKey,
  SystemProgram,
  type AccountInfo,
  type Connection,
  type TransactionInstruction,
} from "@solana/web3.js";
import {
  checkedTokenAccount,
  checkTransferFeeAccount,
  inspectPayoutTokenMint,
} from "../payouts/token.ts";
import { prepareUnsignedTransaction } from "../solana/unsigned-transaction.ts";
import { inspectPumpSwapPool, verifyPumpSwapPool } from "./project.ts";

type Account = AccountInfo<Buffer> | null;
type Pool = SwapSolanaState["pool"];
type TradeAsset = {
  mint: PublicKey;
  tokenProgram: PublicKey;
  decimals: number;
};

interface PurchaseInput {
  pool: PublicKey;
  project: TradeAsset;
  quote: TradeAsset;
  owner: PublicKey;
  feePayer: PublicKey;
  maxQuoteBaseUnits: bigint;
  minProjectBaseUnits: bigint;
  slippageBps: number;
  minContextSlot: number;
  burn: boolean;
}

const BPS = 10_000n;
const MAX_U64 = (1n << 64n) - 1n;
const BUY_V2 = createHash("sha256")
  .update("global:buy_v2")
  .digest()
  .subarray(0, 8);
const bn = (units: bigint) => new BN(units.toString());

function assertPool(pool: Pool, project: TradeAsset, quote: TradeAsset) {
  if (!pool.baseMint.equals(project.mint) || !pool.quoteMint.equals(quote.mint))
    throw new Error(
      "Buy requires the pinned project as pool base and the pinned fee asset as pool quote",
    );
  if (pool.isCashbackCoin || pool.isMayhemMode || pool.isHolderReward)
    throw new Error("Buy requires a standard PumpSwap v2 pool");
}

function programAccount(info: Account, owner: PublicKey, label: string) {
  if (!info || info.executable || !info.owner.equals(owner))
    throw new Error(`Invalid PumpSwap ${label} account`);
  return info;
}

function walletBalance(key: PublicKey, account: Account) {
  if (
    key.equals(PublicKey.default) ||
    !PublicKey.isOnCurve(key.toBytes()) ||
    (account &&
      (account.executable ||
        !account.owner.equals(SystemProgram.programId) ||
        account.data.length !== 0 ||
        !Number.isSafeInteger(account.lamports) ||
        account.lamports < 0))
  )
    throw new Error("Purchase requires an ordinary Solana wallet");
  return BigInt(account?.lamports ?? 0);
}

function validateInput(input: PurchaseInput) {
  const {
    project,
    quote,
    maxQuoteBaseUnits,
    minProjectBaseUnits,
    slippageBps,
    minContextSlot,
    owner,
    feePayer,
  } = input;
  if (
    maxQuoteBaseUnits <= 0n ||
    maxQuoteBaseUnits > MAX_U64 ||
    minProjectBaseUnits <= 0n ||
    minProjectBaseUnits > MAX_U64 ||
    !Number.isInteger(slippageBps) ||
    slippageBps < 0 ||
    slippageBps > Number(BPS) ||
    !Number.isSafeInteger(minContextSlot) ||
    minContextSlot < 0
  )
    throw new Error(
      "Invalid purchase budget, minimum output, slippage or slot",
    );
  if (owner.equals(feePayer))
    throw new Error("Purchase requires a separate SOL fee payer");
  if (
    project.mint.equals(quote.mint) ||
    project.mint.equals(NATIVE_MINT) ||
    project.mint.equals(NATIVE_MINT_2022) ||
    quote.mint.equals(NATIVE_MINT_2022) ||
    (quote.mint.equals(NATIVE_MINT) &&
      (!quote.tokenProgram.equals(TOKEN_PROGRAM_ID) || quote.decimals !== 9)) ||
    [project, quote].some(
      ({ mint, tokenProgram, decimals }) =>
        mint.equals(PublicKey.default) ||
        ![TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID].some((id) =>
          id.equals(tokenProgram),
        ) ||
        !Number.isInteger(decimals) ||
        decimals < 0 ||
        decimals > 255,
    )
  )
    throw new Error("Unsupported pinned purchase assets");
}

function sizePurchase(state: SwapSolanaState, input: PurchaseInput) {
  const {
    pool,
    globalConfig,
    feeConfig,
    baseMintAccount,
    poolBaseAmount,
    poolQuoteAmount,
    quoteTransferFee,
  } = state;
  if (
    poolBaseAmount.lten(0) ||
    poolQuoteAmount.add(pool.virtualQuoteReserves).lten(0) ||
    poolQuoteAmount.lt(pool.protocolFees.add(pool.creatorFees))
  )
    throw new Error("PumpSwap purchase has unusable reserves");
  const slippageFactor = BPS + BigInt(input.slippageBps);
  const sizingBudget = (input.maxQuoteBaseUnits * BPS) / slippageFactor;
  const pricing = {
    slippage: 0,
    baseReserve: poolBaseAmount,
    quoteReserve: poolQuoteAmount,
    virtualQuoteReserves: pool.virtualQuoteReserves,
    globalConfig,
    feeConfig,
    baseMintAccount,
    baseMint: pool.baseMint,
    quoteMint: pool.quoteMint,
    coinCreator: pool.coinCreator,
    creator: pool.creator,
    creatorFeeBps: pool.creatorFeeBps,
    quoteTransferFee,
    tradeV2: true,
  };
  const { base } = buyQuoteInput({ ...pricing, quote: bn(sizingBudget) });
  const baseOut = BigInt(base.toString());
  if (baseOut < input.minProjectBaseUnits || base.gte(poolBaseAmount))
    throw new Error("Purchase cannot reach the minimum net project output");
  const { uiQuote } = buyBaseInput({ ...pricing, base });
  const estimate = BigInt(uiQuote.toString());
  const quoteCap = (estimate * slippageFactor + BPS - 1n) / BPS;
  if (estimate <= 0n || quoteCap > input.maxQuoteBaseUnits)
    throw new Error("Purchase would exceed the maximum gross quote budget");
  return { baseOut, quoteCap, estimate };
}

export async function planPumpSwapPurchase(
  connection: Connection,
  input: PurchaseInput,
) {
  validateInput(input);
  const { pool: poolKey, project, quote, owner, feePayer } = input;
  const discovered = await inspectPumpSwapPool(
    connection,
    poolKey,
    input.minContextSlot,
  );
  if (
    !Number.isSafeInteger(discovered.slot) ||
    discovered.slot < input.minContextSlot
  )
    throw new Error("PumpSwap pool snapshot is stale");
  assertPool(discovered.pool, project, quote);
  const baseVault = discovered.pool.poolBaseTokenAccount;
  const quoteVault = discovered.pool.poolQuoteTokenAccount;
  const [baseAccount, quoteAccount] = [project, quote].map(
    ({ mint, tokenProgram }) =>
      getAssociatedTokenAddressSync(mint, owner, false, tokenProgram),
  );
  const accumulator = userVolumeAccumulatorPda(owner);
  const keys = [
    poolKey,
    GLOBAL_CONFIG_PDA,
    PUMP_AMM_FEE_CONFIG_PDA,
    project.mint,
    quote.mint,
    baseVault,
    quoteVault,
    baseAccount,
    quoteAccount,
    accumulator,
    owner,
    feePayer,
  ];
  const {
    context: { slot },
    value,
  } = await connection.getMultipleAccountsInfoAndContext(keys, {
    commitment: "finalized",
    minContextSlot: discovered.slot,
  });
  if (
    !Number.isSafeInteger(slot) ||
    slot < discovered.slot ||
    value.length !== keys.length
  )
    throw new Error("PumpSwap purchase snapshot is stale or incomplete");
  const [
    poolInfo,
    globalInfo,
    feeInfo,
    baseMintInfo,
    quoteMintInfo,
    poolBaseInfo,
    poolQuoteInfo,
    userBaseInfo,
    userQuoteInfo,
    volumeInfo,
    ownerInfo,
    feePayerInfo,
  ] = value;
  const poolAccountInfo = programAccount(poolInfo, PUMP_AMM_PROGRAM_ID, "pool");
  const pool = verifyPumpSwapPool(
    poolKey,
    PUMP_AMM_SDK.decodePool(poolAccountInfo),
  );
  assertPool(pool, project, quote);
  if (
    !pool.poolBaseTokenAccount.equals(baseVault) ||
    !pool.poolQuoteTokenAccount.equals(quoteVault) ||
    !pool.coinCreator.equals(discovered.pool.coinCreator)
  )
    throw new Error(
      "PumpSwap pool accounts changed while preparing the purchase",
    );
  if (
    poolAccountInfo.data.length < POOL_ACCOUNT_NEW_SIZE ||
    !PUMP_AMM_SDK.decodeUserVolumeAccumulator(
      programAccount(volumeInfo, PUMP_AMM_PROGRAM_ID, "trader volume"),
    ).user.equals(owner)
  )
    throw new Error(
      "Initialize the pool and trader volume account before preparing a purchase",
    );
  const ownerBalance = walletBalance(owner, ownerInfo);
  if (walletBalance(feePayer, feePayerInfo) === 0n)
    throw new Error(
      "Purchase fee payer has no SOL for network fees or account rent",
    );

  const mint = unpackMint(project.mint, baseMintInfo, project.tokenProgram);
  if (getTransferFeeConfig(mint))
    throw new Error(
      "Purchase does not support transfer fees on the project mint",
    );
  const [, { transferFee }] = await Promise.all([
    inspectPayoutTokenMint(
      connection,
      project.mint,
      baseMintInfo,
      project.tokenProgram,
      project.decimals,
      slot,
      null,
    ),
    inspectPayoutTokenMint(
      connection,
      quote.mint,
      quoteMintInfo,
      quote.tokenProgram,
      quote.decimals,
      slot,
      undefined,
    ),
  ]);
  if (!baseMintInfo) throw new Error("Project mint account is missing");
  const baseReserve = checkedTokenAccount(
    baseVault,
    poolBaseInfo,
    project.tokenProgram,
    project.mint,
    poolKey,
  );
  const quoteReserve = checkedTokenAccount(
    quoteVault,
    poolQuoteInfo,
    quote.tokenProgram,
    quote.mint,
    poolKey,
  );
  if (userBaseInfo)
    checkedTokenAccount(
      baseAccount,
      userBaseInfo,
      project.tokenProgram,
      project.mint,
      owner,
    );
  const quoteSource =
    userQuoteInfo &&
    checkedTokenAccount(
      quoteAccount,
      userQuoteInfo,
      quote.tokenProgram,
      quote.mint,
      owner,
    );
  if (transferFee) {
    checkTransferFeeAccount(quoteReserve);
    if (quoteSource) checkTransferFeeAccount(quoteSource);
  }
  const globalConfig = PUMP_AMM_SDK.decodeGlobalConfig(
    programAccount(globalInfo, PUMP_AMM_PROGRAM_ID, "global config"),
  );
  const feeConfig = PUMP_AMM_SDK.decodeFeeConfig(
    programAccount(feeInfo, PUMP_FEE_PROGRAM_ID, "fee config"),
  );
  const swapState = {
    globalConfig,
    feeConfig,
    pool,
    poolKey,
    poolAccountInfo,
    baseMint: project.mint,
    poolBaseAmount: bn(baseReserve.amount),
    poolQuoteAmount: bn(quoteReserve.amount),
    baseTokenProgram: project.tokenProgram,
    quoteTokenProgram: quote.tokenProgram,
    baseMintAccount: MintLayout.decode(baseMintInfo.data),
    user: owner,
    userBaseTokenAccount: baseAccount,
    userQuoteTokenAccount: quoteAccount,
    userBaseAccountInfo: userBaseInfo,
    userQuoteAccountInfo: userQuoteInfo,
    quoteTransferFee: transferFee && {
      basisPoints: transferFee.basisPoints,
      maximumFee: new BN(transferFee.maximumFeeBaseUnits),
    },
  };
  const { baseOut, quoteCap, estimate } = sizePurchase(swapState, input);
  const swap = await PUMP_AMM_SDK.buyV2Instructions(
    swapState,
    bn(baseOut),
    bn(quoteCap),
  );
  const trades = swap.filter((ix) => ix.programId.equals(PUMP_AMM_PROGRAM_ID));
  const [trade] = trades;
  const orderedAccounts = [
    poolKey,
    owner,
    GLOBAL_CONFIG_PDA,
    project.mint,
    quote.mint,
    baseAccount,
    quoteAccount,
    baseVault,
    quoteVault,
    project.tokenProgram,
    quote.tokenProgram,
    SystemProgram.programId,
    accumulator,
    PUMP_AMM_FEE_CONFIG_PDA,
    null,
    PUMP_AMM_EVENT_AUTHORITY_PDA,
    PUMP_AMM_PROGRAM_ID,
  ];
  if (
    trades.length !== 1 ||
    trade.data.length !== 24 ||
    !trade.data.subarray(0, 8).equals(BUY_V2) ||
    trade.data.readBigUInt64LE(8) !== baseOut ||
    trade.data.readBigUInt64LE(16) !== quoteCap ||
    trade.keys.length !== orderedAccounts.length ||
    orderedAccounts.some(
      (key, index) =>
        (key && !key.equals(trade.keys[index].pubkey)) ||
        trade.keys[index].isSigner !== (index === 1),
    )
  )
    throw new Error("PumpSwap returned an unexpected purchase instruction");
  const recipient = globalConfig.buybackFeeRecipients.find(
    (wallet) =>
      !wallet.equals(PublicKey.default) &&
      !wallet.equals(owner) &&
      getAssociatedTokenAddressSync(
        quote.mint,
        wallet,
        true,
        quote.tokenProgram,
      ).equals(trade.keys[14].pubkey),
  );
  if (!recipient)
    throw new Error(
      "PumpSwap purchase has no recognized protocol buyback fee recipient",
    );
  const instructions: TransactionInstruction[] = [];
  // Keep the SDK trade, but fund the ATAs separately and leave any unused WSOL in the owner's ATA.
  const ata = (asset: TradeAsset, address: PublicKey, wallet: PublicKey) =>
    createAssociatedTokenAccountIdempotentInstruction(
      feePayer,
      address,
      wallet,
      asset.mint,
      asset.tokenProgram,
    );
  if (!userBaseInfo) instructions.push(ata(project, baseAccount, owner));
  const quoteBalance = quoteSource?.amount ?? 0n;
  const shortfall = quoteCap > quoteBalance ? quoteCap - quoteBalance : 0n;
  if (shortfall > 0n) {
    if (!quote.mint.equals(NATIVE_MINT) || ownerBalance < shortfall)
      throw new Error(
        "Purchase wallet has insufficient quote funds for the gross cap",
      );
    if (!quoteSource) instructions.push(ata(quote, quoteAccount, owner));
    instructions.push(
      SystemProgram.transfer({
        fromPubkey: owner,
        toPubkey: quoteAccount,
        lamports: shortfall,
      }),
      createSyncNativeInstruction(quoteAccount),
    );
  }
  instructions.push(ata(quote, trade.keys[14].pubkey, recipient), trade);
  if (input.burn)
    instructions.push(
      createBurnCheckedInstruction(
        baseAccount,
        project.mint,
        owner,
        baseOut,
        project.decimals,
        [],
        project.tokenProgram,
      ),
    );
  return {
    ...(await prepareUnsignedTransaction(
      connection,
      feePayer,
      instructions,
      slot,
      [feePayer, owner],
    )),
    operation: {
      kind: input.burn ? ("purchase-and-burn" as const) : ("purchase" as const),
      pool: poolKey.toBase58(),
      owner: owner.toBase58(),
      feePayer: feePayer.toBase58(),
      projectMint: project.mint.toBase58(),
      projectTokenProgram: project.tokenProgram.toBase58(),
      quoteMint: quote.mint.toBase58(),
      quoteTokenProgram: quote.tokenProgram.toBase58(),
      projectAccount: baseAccount.toBase58(),
      quoteAccount: quoteAccount.toBase58(),
      minContextSlot: slot,
      grossQuoteCapBaseUnits: quoteCap.toString(),
      expectedGrossQuoteBaseUnits: estimate.toString(),
      netProjectBaseUnits: baseOut.toString(),
      nativeLamportsWrapped: shortfall.toString(),
      transferFee,
    },
  };
}
