import BN from "bn.js";
import {
  createBurnInstruction,
  NATIVE_MINT,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  unpackAccount,
} from "@solana/spl-token";
import {
  depositLpToken,
  lpMintAta,
  lpMintPda,
  OnlinePumpAmmSdk,
  PUMP_AMM_SDK,
  netOfTransferFee,
  type QuoteTransferFee,
} from "@pump-fun/pump-swap-sdk";
import type { Connection, PublicKey, AccountInfo } from "@solana/web3.js";
import { prepareUnsignedTransaction } from "../solana/unsigned-transaction.ts";
import {
  inspectPumpProject,
  inspectPumpSwapPool,
  requireProjectWallet,
  verifyPumpSwapPool,
} from "./project.ts";

const BPS = 10_000n;
const U64_MAX = (1n << 64n) - 1n;
const bn = (amount: bigint) => new BN(amount.toString());
const min = (a: bigint, b: bigint) => (a < b ? a : b);

interface DepositBudget {
  maxBase: bigint;
  maxQuote: bigint;
  slippageBps: number;
}

export function sizeLiquidityDeposit(
  { maxBase, maxQuote, slippageBps }: DepositBudget,
  reserves: { base: bigint; quote: bigint; supply: bigint },
  transferFee?: QuoteTransferFee | null,
) {
  if (
    [maxBase, maxQuote].some((amount) => amount < 0n || amount > U64_MAX) ||
    !Number.isInteger(slippageBps) ||
    slippageBps < 0 ||
    slippageBps > Number(BPS)
  ) {
    throw new Error("Invalid liquidity deposit budget or slippage");
  }
  const { base, quote, supply } = reserves;
  if (base <= 0n || quote <= 0n || supply <= 0n || supply > U64_MAX)
    throw new Error("Canonical pool has no usable liquidity");
  const buffer = (cap: bigint) => (cap * BPS) / (BPS + BigInt(slippageBps));
  const quoteAfterFee = BigInt(
    netOfTransferFee(transferFee, bn(maxQuote)).toString(),
  );
  const lpOut = min(
    min(
      (buffer(maxBase) * supply) / base,
      (buffer(quoteAfterFee) * supply) / quote,
    ),
    U64_MAX - supply,
  );
  if (lpOut <= 0n) return null;

  const caps = depositLpToken(
    bn(lpOut),
    slippageBps / 100,
    bn(base),
    bn(quote),
    bn(supply),
    transferFee,
  );
  const baseLimit = BigInt(caps.maxBase.toString());
  const quoteLimit = BigInt(caps.maxQuote.toString());
  if (baseLimit > maxBase || quoteLimit > maxQuote) return null;
  return { lpOut, maxBase: baseLimit, maxQuote: quoteLimit };
}

function lpBurn(pool: PublicKey, owner: PublicKey, amount: bigint) {
  const mint = lpMintPda(pool);
  return createBurnInstruction(
    lpMintAta(mint, owner),
    mint,
    owner,
    amount,
    [],
    TOKEN_2022_PROGRAM_ID,
  );
}

async function selectLiquidityPool(
  connection: Connection,
  mint: PublicKey,
  wallet: PublicKey,
  address?: PublicKey,
) {
  const project = await inspectPumpProject(connection, mint);
  requireProjectWallet(project, wallet);
  if (!address || address.equals(project.pool)) {
    if (!project.decodedPool)
      throw new Error(
        "Select a PumpSwap pool or wait for the canonical pool to graduate",
      );
    return {
      address: project.pool,
      pool: project.decodedPool,
      slot: project.slot,
      canonical: true,
    };
  }
  const selected = await inspectPumpSwapPool(connection, address, project.slot);
  if (
    !selected.pool.baseMint.equals(mint) &&
    !selected.pool.quoteMint.equals(mint)
  ) {
    throw new Error(
      "The selected PumpSwap pool does not include the project mint",
    );
  }
  return { address, ...selected, canonical: false };
}

function spendableToken(
  address: PublicKey,
  info: AccountInfo<Buffer> | null,
  program: PublicKey,
  mint: PublicKey,
  wallet: PublicKey,
  cap: bigint,
) {
  if (
    !program.equals(TOKEN_PROGRAM_ID) &&
    !program.equals(TOKEN_2022_PROGRAM_ID)
  )
    throw new Error("Invalid PumpSwap token program");
  // The SDK wraps wallet SOL for either WSOL leg. Simulation checks SOL and rent.
  if (mint.equals(NATIVE_MINT)) {
    if (!program.equals(TOKEN_PROGRAM_ID))
      throw new Error("Invalid wrapped SOL token program");
    return cap;
  }
  if (!info) return 0n;
  const account = unpackAccount(address, info, program);
  if (
    !account.owner.equals(wallet) ||
    !account.mint.equals(mint) ||
    !account.isInitialized ||
    account.isFrozen
  ) {
    throw new Error("Invalid project token account for the selected pair");
  }
  return min(cap, account.amount);
}

export async function planLiquidityDeposit(
  connection: Connection,
  mint: PublicKey,
  wallet: PublicKey,
  budget: DepositBudget,
  burnNewLp = false,
  poolAddress?: PublicKey,
) {
  const { address, pool, slot, canonical } = await selectLiquidityPool(
    connection,
    mint,
    wallet,
    poolAddress,
  );
  const state = await new OnlinePumpAmmSdk(connection).liquiditySolanaState(
    address,
    wallet,
  );
  verifyPumpSwapPool(address, state.pool);
  if (
    !state.poolKey.equals(address) ||
    (canonical && !state.pool.coinCreator.equals(pool.coinCreator)) ||
    !state.poolBaseTokenAccount.mint.equals(pool.baseMint) ||
    !state.poolQuoteTokenAccount.mint.equals(pool.quoteMint) ||
    !state.poolBaseTokenAccount.owner.equals(address) ||
    !state.poolQuoteTokenAccount.owner.equals(address)
  ) {
    throw new Error("PumpSwap pool changed before the deposit");
  }
  const maxBase = spendableToken(
    state.userBaseTokenAccount,
    state.userBaseAccountInfo,
    state.baseTokenProgram,
    pool.baseMint,
    wallet,
    budget.maxBase,
  );
  const maxQuote = spendableToken(
    state.userQuoteTokenAccount,
    state.userQuoteAccountInfo,
    state.quoteTokenProgram,
    pool.quoteMint,
    wallet,
    budget.maxQuote,
  );
  const sizing = sizeLiquidityDeposit(
    { ...budget, maxBase, maxQuote },
    {
      base: state.poolBaseTokenAccount.amount,
      quote:
        state.poolQuoteTokenAccount.amount -
        BigInt(state.pool.protocolFees.toString()) -
        BigInt(state.pool.creatorFees.toString()),
      supply: BigInt(state.pool.lpSupply.toString()),
    },
    state.quoteTransferFee,
  );
  if (!sizing) return null;
  const instructions = await PUMP_AMM_SDK.depositInstructionsInternal(
    state,
    bn(sizing.lpOut),
    bn(sizing.maxBase),
    bn(sizing.maxQuote),
  );
  if (burnNewLp) instructions.push(lpBurn(address, wallet, sizing.lpOut));
  return {
    ...(await prepareUnsignedTransaction(
      connection,
      wallet,
      instructions,
      slot,
    )),
    operation: {
      kind: burnNewLp ? ("deposit-and-burn" as const) : ("deposit" as const),
      pool: address.toBase58(),
      baseMint: pool.baseMint.toBase58(),
      quoteMint: pool.quoteMint.toBase58(),
      baseTokenProgram: state.baseTokenProgram.toBase58(),
      quoteTokenProgram: state.quoteTokenProgram.toBase58(),
      owner: wallet.toBase58(),
      ...sizing,
    },
  };
}

export async function planExistingLpBurn(
  connection: Connection,
  mint: PublicKey,
  wallet: PublicKey,
  amount: bigint,
  poolAddress?: PublicKey,
) {
  if (amount <= 0n || amount > U64_MAX)
    throw new Error("Invalid LP burn amount");
  const { address, pool, slot } = await selectLiquidityPool(
    connection,
    mint,
    wallet,
    poolAddress,
  );
  const lpMint = lpMintPda(address);
  const accountAddress = lpMintAta(lpMint, wallet);
  const info = await connection.getAccountInfo(accountAddress, {
    commitment: "finalized",
    minContextSlot: slot,
  });
  const account = unpackAccount(accountAddress, info, TOKEN_2022_PROGRAM_ID);
  if (
    !account.owner.equals(wallet) ||
    !account.mint.equals(lpMint) ||
    account.isFrozen ||
    account.amount < amount
  ) {
    throw new Error(
      "Project wallet does not hold enough spendable canonical LP tokens",
    );
  }
  return {
    ...(await prepareUnsignedTransaction(
      connection,
      wallet,
      [lpBurn(address, wallet, amount)],
      slot,
    )),
    operation: {
      kind: "burn-lp",
      pool: address.toBase58(),
      baseMint: pool.baseMint.toBase58(),
      quoteMint: pool.quoteMint.toBase58(),
      owner: wallet.toBase58(),
      amount,
    } as const,
  };
}
