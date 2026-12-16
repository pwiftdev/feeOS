import BN from "bn.js";
import {
  bondingCurvePda,
  getBuyTokenAmountFromSolAmount,
  OnlinePumpSdk,
  PUMP_SDK,
} from "@pump-fun/pump-sdk";
import {
  buyBaseInput,
  buyQuoteInput,
  OnlinePumpAmmSdk,
  PUMP_AMM_SDK,
  type SwapSolanaState,
} from "@pump-fun/pump-swap-sdk";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createBurnCheckedInstruction,
  getAssociatedTokenAddressSync,
  getMint,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import {
  type AddressLookupTableAccount,
  ComputeBudgetProgram,
  type Connection,
  PublicKey,
  SystemProgram,
  type TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import {
  claimableLamports,
  type CoinSummary,
  describeCoin,
  routeBlocker,
} from "./coin.ts";
import { allocateHolderRewards, planHolderRewards } from "./holder-rewards.ts";
import { jupiterSwapToUsdc, USDC_MINT } from "./jupiter.ts";
import { type Allocation, allocate, type Leg, LegError } from "./legs.ts";

export class PlanError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export const MIN_CLAIM_LAMPORTS = 2_000_000n; // 0.002 SOL
const SLIPPAGE_PCT = 3; // buy and deposit tolerance, in percent
const PRIORITY_MICRO_LAMPORTS = 20_000;
export const BUYBACK_UNITS = 400_000;
export const LIQUIDITY_UNITS = 500_000;
const bn = (value: bigint) => new BN(value.toString());

export type TxKind = "claim" | "buyback" | "liquidity" | "usdc";

export interface PlannedTransaction {
  kind: TxKind;
  description: string;
  transaction: string; // base64 unsigned v0 transaction
  message: string; // base64 message bytes, used to check what the wallet signed
  lastValidBlockHeight: number;
  details: Record<string, string>;
}

function budget(units: number) {
  return [
    ComputeBudgetProgram.setComputeUnitLimit({ units }),
    ComputeBudgetProgram.setComputeUnitPrice({
      microLamports: PRIORITY_MICRO_LAMPORTS,
    }),
  ];
}

async function compile(
  connection: Connection,
  payer: PublicKey,
  instructions: TransactionInstruction[],
  lookupTables: AddressLookupTableAccount[] = [],
) {
  const { blockhash, lastValidBlockHeight } =
    await connection.getLatestBlockhash("confirmed");
  const message = new TransactionMessage({
    payerKey: payer,
    recentBlockhash: blockhash,
    instructions,
  }).compileToV0Message(lookupTables);
  if (
    message.header.numRequiredSignatures !== 1 ||
    !message.staticAccountKeys[0].equals(payer)
  )
    throw new PlanError("unexpected_signer", "Transaction needs an unexpected signer");
  const transaction = new VersionedTransaction(message);
  const bytes = transaction.serialize();
  if (bytes.length > 1232)
    throw new PlanError("transaction_too_large", "Too many destinations for one transaction");
  return {
    transaction: Buffer.from(bytes).toString("base64"),
    message: Buffer.from(message.serialize()).toString("base64"),
    lastValidBlockHeight,
  };
}

async function claimTransaction(
  connection: Connection,
  creator: PublicKey,
  allocations: Allocation[],
  rewards: { wallet: string; lamports: bigint }[],
) {
  const collect = await new OnlinePumpSdk(
    connection,
  ).collectCoinCreatorFeeInstructions(creator, creator);
  const direct = allocations.flatMap(({ leg, lamports, skipped }) =>
    leg.type === "wallet" && !skipped && lamports > 0n ? [{ wallet: leg.address, lamports }] : [],
  );
  const transfers = [...direct, ...rewards].map(({ wallet, lamports }) =>
    SystemProgram.transfer({ fromPubkey: creator, toPubkey: new PublicKey(wallet), lamports }),
  );
  return compile(connection, creator, [...budget(250_000), ...collect, ...transfers]);
}

// Buys the coin with exactly the leg's SOL budget at most, then burns exactly the bought amount.
// `creator` is the signing wallet: the creator for manual runs, the project wallet for automation.
export async function buybackInstructions(
  connection: Connection,
  coin: CoinSummary,
  creator: PublicKey,
  lamports: bigint,
) {
  const mint = new PublicKey(coin.mint);
  const { tokenProgram, decimals } = await mintInfo(connection, mint);
  const spend = (lamports * 100n) / BigInt(100 + SLIPPAGE_PCT);
  let tokens: BN;
  let instructions: TransactionInstruction[];
  if (!coin.graduated) {
    const sdk = new OnlinePumpSdk(connection);
    const [global, feeConfig, state, supply] = await Promise.all([
      sdk.fetchGlobal(),
      sdk.fetchFeeConfig(),
      sdk.fetchBuyState(mint, creator, tokenProgram),
      getMint(connection, mint, "confirmed", tokenProgram),
    ]);
    if (state.bondingCurve.complete)
      throw new PlanError("curve_complete", "The coin is migrating to PumpSwap. Try again shortly.");
    tokens = getBuyTokenAmountFromSolAmount({
      global,
      feeConfig,
      mintSupply: bn(supply.supply),
      bondingCurve: state.bondingCurve,
      amount: bn(spend),
      quoteMint: state.quoteMint,
      quoteTransferFee: state.quoteTransferFee,
    });
    if (tokens.lten(0))
      throw new PlanError("buy_too_small", "Buyback amount is too small");
    instructions = await PUMP_SDK.buyV2Instructions({
      global,
      bondingCurveAccountInfo: state.bondingCurveAccountInfo,
      bondingCurve: state.bondingCurve,
      associatedUserAccountInfo: state.associatedUserAccountInfo,
      mint,
      user: creator,
      amount: tokens,
      quoteAmount: bn(spend),
      slippage: SLIPPAGE_PCT,
      tokenProgram,
      quoteTokenProgram: state.quoteTokenProgram,
    });
  } else {
    const state = await new OnlinePumpAmmSdk(connection).swapSolanaState(
      new PublicKey(coin.pool!),
      creator,
    );
    const sized = sizeAmmBuy(state, lamports);
    tokens = sized.base;
    instructions = await PUMP_AMM_SDK.buyV2Instructions(state, sized.base, sized.maxQuote);
  }
  const account = getAssociatedTokenAddressSync(mint, creator, false, tokenProgram);
  instructions.push(
    createBurnCheckedInstruction(
      account,
      mint,
      creator,
      BigInt(tokens.toString()),
      decimals,
      [],
      tokenProgram,
    ),
  );
  return {
    instructions,
    details: {
      maxSpendLamports: lamports.toString(),
      burnBaseUnits: tokens.toString(),
      decimals: String(decimals),
      venue: coin.graduated ? "PumpSwap" : "Pump.fun bonding curve",
    },
  };
}

async function buybackTransaction(
  connection: Connection,
  coin: CoinSummary,
  creator: PublicKey,
  lamports: bigint,
) {
  const { instructions, details } = await buybackInstructions(connection, coin, creator, lamports);
  const compiled = await compile(connection, creator, [...budget(BUYBACK_UNITS), ...instructions]);
  return { ...compiled, details };
}

function ammPricing(state: SwapSolanaState) {
  const { pool } = state;
  return {
    slippage: 0,
    baseReserve: state.poolBaseAmount,
    quoteReserve: state.poolQuoteAmount,
    virtualQuoteReserves: pool.virtualQuoteReserves,
    globalConfig: state.globalConfig,
    feeConfig: state.feeConfig,
    baseMintAccount: state.baseMintAccount,
    baseMint: pool.baseMint,
    quoteMint: pool.quoteMint,
    coinCreator: pool.coinCreator,
    creator: pool.creator,
    creatorFeeBps: pool.creatorFeeBps,
    quoteTransferFee: state.quoteTransferFee,
    tradeV2: true,
  };
}

// Exact base out for at most `lamports` of SOL, slippage included.
function sizeAmmBuy(state: SwapSolanaState, lamports: bigint) {
  const pricing = ammPricing(state);
  const spend = (lamports * 100n) / BigInt(100 + SLIPPAGE_PCT);
  const { base } = buyQuoteInput({ ...pricing, quote: bn(spend) });
  if (base.lten(0) || base.gte(state.poolBaseAmount))
    throw new PlanError("buy_too_small", "Buy amount is too small for this pool");
  const { uiQuote } = buyBaseInput({ ...pricing, base });
  const estimate = BigInt(uiQuote.toString());
  const maxQuote = (estimate * BigInt(100 + SLIPPAGE_PCT) + 99n) / 100n;
  if (maxQuote > lamports)
    throw new PlanError("buy_over_budget", "Pool price moved; try again");
  return { base, maxQuote: bn(maxQuote), estimate };
}

// Spends at most the leg's SOL: buys the coin for one side, deposits both sides into
// the coin's canonical PumpSwap pool, and leaves the LP tokens in the signing wallet.
export async function liquidityInstructions(
  connection: Connection,
  coin: CoinSummary,
  creator: PublicKey,
  lamports: bigint,
) {
  if (!coin.graduated || !coin.pool)
    throw new PlanError("not_graduated", "Liquidity needs the coin's PumpSwap pool");
  const amm = new OnlinePumpAmmSdk(connection);
  const pool = new PublicKey(coin.pool);
  const [swap, liquidity] = await Promise.all([
    amm.swapSolanaState(pool, creator),
    amm.liquiditySolanaState(pool, creator),
  ]);
  let depositQuote = (lamports * 45n) / 100n;
  for (let attempt = 0; attempt < 4; attempt++) {
    const deposit = PUMP_AMM_SDK.depositQuoteInput(liquidity, bn(depositQuote), SLIPPAGE_PCT);
    const pricing = ammPricing(swap);
    if (deposit.maxBase.gte(swap.poolBaseAmount))
      throw new PlanError("buy_too_small", "Pool is too small for this deposit");
    const { uiQuote } = buyBaseInput({ ...pricing, base: deposit.maxBase });
    const buyCap =
      (BigInt(uiQuote.toString()) * BigInt(100 + SLIPPAGE_PCT) + 99n) / 100n;
    const total = buyCap + BigInt(deposit.maxQuote.toString());
    if (total <= lamports) {
      const instructions = [
        ...(await PUMP_AMM_SDK.buyV2Instructions(swap, deposit.maxBase, bn(buyCap))),
        ...(await PUMP_AMM_SDK.depositInstructionsInternal(
          liquidity,
          deposit.lpToken,
          deposit.maxBase,
          deposit.maxQuote,
        )),
      ];
      return {
        instructions,
        lpMint: liquidity.pool.lpMint,
        lpTokens: BigInt(deposit.lpToken.toString()),
        details: {
          maxSpendLamports: total.toString(),
          lpTokens: deposit.lpToken.toString(),
          baseUnits: deposit.maxBase.toString(),
          pool: coin.pool,
        },
      };
    }
    depositQuote = (depositQuote * lamports * 98n) / (total * 100n);
  }
  throw new PlanError("buy_over_budget", "Could not size the deposit; try again");
}

async function liquidityTransaction(
  connection: Connection,
  coin: CoinSummary,
  creator: PublicKey,
  lamports: bigint,
) {
  const { instructions, details } = await liquidityInstructions(connection, coin, creator, lamports);
  const compiled = await compile(connection, creator, [...budget(LIQUIDITY_UNITS), ...instructions]);
  return { ...compiled, details };
}

async function usdcTransaction(
  connection: Connection,
  creator: PublicKey,
  leg: Extract<Leg, { type: "usdc" }>,
  lamports: bigint,
) {
  const owner = new PublicKey(leg.address);
  const destination = getAssociatedTokenAddressSync(USDC_MINT, owner, false, TOKEN_PROGRAM_ID);
  const swap = await jupiterSwapToUsdc({
    user: creator,
    lamports,
    destination,
    slippageBps: 100,
  });
  const lookupTables = (
    await Promise.all(
      swap.lookupTables.map((key) => connection.getAddressLookupTable(key)),
    )
  ).flatMap(({ value }) => (value ? [value] : []));
  if (lookupTables.length !== swap.lookupTables.length)
    throw new PlanError("swap_unavailable", "Swap route is unavailable right now");
  const compiled = await compile(
    connection,
    creator,
    [
      ...swap.computeBudget,
      createAssociatedTokenAccountIdempotentInstruction(
        creator,
        destination,
        owner,
        USDC_MINT,
        TOKEN_PROGRAM_ID,
      ),
      ...swap.instructions,
    ],
    lookupTables,
  );
  return {
    ...compiled,
    details: {
      spendLamports: lamports.toString(),
      expectedUsdcBaseUnits: swap.outAmount,
      minimumUsdcBaseUnits: swap.minOut,
      recipient: leg.address,
    },
  };
}

export async function mintInfo(connection: Connection, mint: PublicKey) {
  const info = await connection.getAccountInfo(mint, "confirmed");
  if (!info) throw new PlanError("unverified_mint", "Coin mint not found");
  const decoded = await getMint(connection, mint, "confirmed", info.owner);
  return { tokenProgram: info.owner, decimals: decoded.decimals };
}

const lamportsText = (value: bigint) => {
  const whole = value / 1_000_000_000n;
  const frac = (value % 1_000_000_000n).toString().padStart(9, "0").replace(/0+$/, "");
  return `${whole}${frac ? `.${frac}` : ""} SOL`;
};

export async function legTransaction(
  connection: Connection,
  coin: CoinSummary,
  creator: PublicKey,
  leg: Allocation["leg"],
  lamports: bigint,
): Promise<PlannedTransaction | null> {
  if (leg.type === "buyback_burn") {
    const tx = await buybackTransaction(connection, coin, creator, lamports);
    return {
      kind: "buyback",
      description: `Buy back ${coin.symbol ? `$${coin.symbol}` : "the coin"} with up to ${lamportsText(lamports)} and burn it`,
      ...tx,
    };
  }
  if (leg.type === "liquidity") {
    const tx = await liquidityTransaction(connection, coin, creator, lamports);
    return {
      kind: "liquidity",
      description: `Add up to ${lamportsText(lamports)} of liquidity to the PumpSwap pool`,
      ...tx,
    };
  }
  if (leg.type === "usdc") {
    const tx = await usdcTransaction(connection, creator, leg, lamports);
    return {
      kind: "usdc",
      description: `Swap ${lamportsText(lamports)} to USDC for ${leg.label}`,
      ...tx,
    };
  }
  return null;
}

export async function planRun(
  connection: Connection,
  input: { wallet: string; mint: string; legs: Leg[] },
) {
  const creator = new PublicKey(input.wallet);
  const mint = new PublicKey(input.mint);
  const { summary: coin, project } = await describeCoin(connection, mint);
  const blocked = routeBlocker(coin, input.wallet);
  if (blocked) throw new PlanError(blocked, "This wallet cannot route this coin's fees");
  const claim = await claimableLamports(connection, creator);
  if (claim < MIN_CLAIM_LAMPORTS)
    throw new PlanError(
      "nothing_to_claim",
      `At least ${lamportsText(MIN_CLAIM_LAMPORTS)} of creator fees is needed to run the flow`,
    );
  const allocations = allocate(claim, input.legs);
  for (const item of allocations)
    if (item.leg.type === "liquidity" && !coin.graduated && !item.skipped) {
      item.skipped = true;
      allocations[allocations.length - 1].lamports += item.lamports;
      item.lamports = 0n;
    }

  const transactions: PlannedTransaction[] = [];
  const holderShare = allocations.find(({ leg, skipped }) => leg.type === "holder_rewards" && !skipped);
  const keep = allocations[allocations.length - 1];
  const skipHolders = (reason: string) => {
    if (!holderShare) return;
    keep.lamports += holderShare.lamports;
    holderShare.lamports = 0n;
    holderShare.skipped = true;
    holderShare.reason = reason;
  };
  let holderRewards: Awaited<ReturnType<typeof planHolderRewards>> | null = null;
  if (holderShare)
    try {
      holderRewards = await planHolderRewards(
        connection,
        mint,
        project.base.tokenProgram,
        [creator, bondingCurvePda(mint), project.pool],
        holderShare.lamports,
        project.slot,
      );
    } catch (error) {
      // A holder snapshot problem never blocks the claim or the other destinations.
      if (!(error instanceof LegError)) throw error;
      skipHolders(error.message);
    }
  let claimTx: Awaited<ReturnType<typeof claimTransaction>> | undefined;
  // Pay as many of the top holders as fit in the claim transaction.
  for (let count = holderRewards?.ranked.length ?? 0; ; count--) {
    if (holderRewards && holderShare && !holderShare.skipped) {
      holderRewards.payouts = count > 0
        ? allocateHolderRewards(holderRewards.ranked.slice(0, count), holderShare.lamports, holderRewards.minimum)
        : [];
      if (!holderRewards.payouts.length) {
        skipHolders("No holder would receive the minimum payout");
        holderRewards = null;
      }
    }
    try {
      claimTx = await claimTransaction(connection, creator, allocations, holderRewards?.payouts ?? []);
      break;
    } catch (error) {
      if (!(error instanceof PlanError) || error.code !== "transaction_too_large" || !holderRewards || count <= 1) {
        if (error instanceof PlanError && error.code === "transaction_too_large" && holderRewards) {
          skipHolders("Holder payouts do not fit next to your other destinations");
          holderRewards = null;
          continue;
        }
        throw error;
      }
    }
  }
  if (holderShare && holderRewards) {
    const paid = holderRewards.payouts.reduce((sum, { lamports }) => sum + lamports, 0n);
    keep.lamports += holderShare.lamports - paid;
    holderShare.lamports = paid;
  }
  const sent = allocations.filter((a) => a.leg.type === "wallet" && !a.skipped);
  transactions.push({
    kind: "claim",
    description: [
      `Claim ${lamportsText(claim)} of creator fees`,
      sent.length ? `pay ${sent.length} wallet${sent.length > 1 ? "s" : ""}` : "",
      holderRewards?.payouts.length
        ? `reward ${holderRewards.payouts.length} holder${holderRewards.payouts.length > 1 ? "s" : ""}`
        : "",
    ].filter(Boolean).join(sent.length && holderRewards?.payouts.length ? ", " : " and ").replace(/, (reward)/, " and $1"),
    details: {
      claimLamports: claim.toString(),
      ...(holderRewards && {
        holderSnapshotSlot: String(holderRewards.slot),
        holderPayouts: JSON.stringify(holderRewards.payouts.map(({ wallet, lamports }) => ({ wallet, lamports: lamports.toString() }))),
      }),
    },
    ...claimTx,
  });
  for (const item of allocations) {
    if (item.skipped || item.lamports <= 0n) continue;
    const tx = await legTransaction(connection, coin, creator, item.leg, item.lamports);
    if (tx) transactions.push(tx);
  }
  return { coin, claim, allocations, transactions };
}
