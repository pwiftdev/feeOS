import {
  NATIVE_MINT,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  unpackMint,
} from "@solana/spl-token";
import {
  bondingCurvePda,
  feeSharingConfigPda,
  normalizeQuoteMint,
  PUMP_AMM_PROGRAM_ID,
  PUMP_FEE_PROGRAM_ID,
  PUMP_PROGRAM_ID,
  PUMP_SDK,
} from "@pump-fun/pump-sdk";
import {
  canonicalPumpPoolPda,
  lpMintPda,
  poolPda,
  PUMP_AMM_SDK,
} from "@pump-fun/pump-swap-sdk";
import {
  type AccountInfo,
  type Connection,
  type PublicKey,
} from "@solana/web3.js";

function readMint(mint: PublicKey, info: AccountInfo<Buffer> | null) {
  if (
    !info ||
    (!info.owner.equals(TOKEN_PROGRAM_ID) &&
      !info.owner.equals(TOKEN_2022_PROGRAM_ID))
  ) {
    throw new Error("Pair requires a verified SPL Token or Token-2022 mint");
  }
  const decoded = unpackMint(mint, info, info.owner);
  if (!decoded.isInitialized) throw new Error("Pair mint is not initialized");
  return { mint, tokenProgram: info.owner, decimals: decoded.decimals };
}

export function verifyPumpSwapPool(
  address: PublicKey,
  pool: ReturnType<typeof PUMP_AMM_SDK.decodePool>,
) {
  if (
    !address.equals(
      poolPda(pool.index, pool.creator, pool.baseMint, pool.quoteMint),
    ) ||
    !pool.lpMint.equals(lpMintPda(address))
  ) {
    throw new Error("Invalid PumpSwap pool or LP mint address");
  }
  return pool;
}

function readPool(address: PublicKey, info: AccountInfo<Buffer>) {
  if (!info.owner.equals(PUMP_AMM_PROGRAM_ID))
    throw new Error("Invalid PumpSwap pool owner");
  return verifyPumpSwapPool(address, PUMP_AMM_SDK.decodePool(info));
}

export async function inspectPumpProject(
  connection: Connection,
  mint: PublicKey,
) {
  const curve = bondingCurvePda(mint);
  const sharing = feeSharingConfigPda(mint);
  const {
    context: first,
    value: [mintInfo, curveInfo, sharingInfo],
  } = await connection.getMultipleAccountsInfoAndContext(
    [mint, curve, sharing],
    "finalized",
  );
  if (!curveInfo?.owner.equals(PUMP_PROGRAM_ID))
    throw new Error("Mint is not a verified Pump.fun coin");
  const base = readMint(mint, mintInfo);
  const bondingCurve = PUMP_SDK.decodeBondingCurve(curveInfo);
  const quoteMint = normalizeQuoteMint(bondingCurve.quoteMint);
  if (quoteMint.equals(mint))
    throw new Error("Pump.fun coin has an invalid quote mint");
  if (
    bondingCurve.isHolderReward ||
    bondingCurve.isCashbackCoin ||
    bondingCurve.isMayhemMode
  ) {
    throw new Error("Only standard Pump.fun creator-fee modes are eligible");
  }
  const pool = canonicalPumpPoolPda(mint, quoteMint);
  const native = quoteMint.equals(NATIVE_MINT);
  const {
    context,
    value: [poolInfo, quoteInfo],
  } = await connection.getMultipleAccountsInfoAndContext(
    native ? [pool] : [pool, quoteMint],
    { commitment: "finalized", minContextSlot: first.slot },
  );
  const quote = native
    ? { mint: quoteMint, tokenProgram: TOKEN_PROGRAM_ID, decimals: 9 }
    : readMint(quoteMint, quoteInfo);
  const decodedPool = poolInfo ? readPool(pool, poolInfo) : null;
  if (
    decodedPool &&
    (!decodedPool.baseMint.equals(mint) ||
      !decodedPool.quoteMint.equals(quoteMint))
  ) {
    throw new Error("Invalid canonical PumpSwap pool pair");
  }
  if (sharingInfo && !sharingInfo.owner.equals(PUMP_FEE_PROGRAM_ID))
    throw new Error("Invalid Pump fee-sharing account owner");
  const config = sharingInfo ? PUMP_SDK.decodeSharingConfig(sharingInfo) : null;
  if (
    config &&
    (!config.mint.equals(mint) ||
      !bondingCurve.creator.equals(sharing) ||
      (decodedPool && !decodedPool.coinCreator.equals(sharing)))
  ) {
    throw new Error(
      "Pump creator fees are not routed to the canonical fee-sharing account",
    );
  }
  const phase = decodedPool
    ? "pumpswap"
    : bondingCurve.complete
      ? "migrating"
      : "bonding";
  return {
    mint,
    pool,
    sharing,
    config,
    phase,
    base,
    quote,
    bondingCurve,
    decodedPool,
    slot: context.slot,
  } as const;
}

export async function inspectPumpSwapPool(
  connection: Connection,
  address: PublicKey,
  minContextSlot: number,
) {
  const { context, value } = await connection.getAccountInfoAndContext(
    address,
    { commitment: "finalized", minContextSlot },
  );
  if (!value) throw new Error("PumpSwap pool does not exist");
  return { pool: readPool(address, value), slot: context.slot };
}

export type PumpProject = Awaited<ReturnType<typeof inspectPumpProject>>;

export function requireProjectWallet(project: PumpProject, wallet: PublicKey) {
  const config = project.config;
  if (
    !config?.adminRevoked ||
    config.shareholders.length !== 1 ||
    config.shareholders[0].shareBps !== 10_000 ||
    !config.shareholders[0].address.equals(wallet)
  ) {
    throw new Error("Pump fees must be locked to the project's revenue wallet");
  }
}
