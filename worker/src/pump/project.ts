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

type PumpProjectErrorCode =
  "unverified_mint" | "unsupported_fee_mode" | "invalid_pump_state";

export class PumpProjectError extends Error {
  readonly code: PumpProjectErrorCode;

  constructor(code: PumpProjectErrorCode, message: string) {
    super(message);
    this.name = "PumpProjectError";
    this.code = code;
  }
}

function decodeAccount<T>(decode: () => T): T {
  try {
    return decode();
  } catch {
    throw new PumpProjectError(
      "invalid_pump_state",
      "Pump or token account could not be decoded",
    );
  }
}

function readMint(mint: PublicKey, info: AccountInfo<Buffer> | null) {
  if (
    !info ||
    (!info.owner.equals(TOKEN_PROGRAM_ID) &&
      !info.owner.equals(TOKEN_2022_PROGRAM_ID))
  ) {
    throw new PumpProjectError(
      "invalid_pump_state",
      "Pair requires a verified SPL Token or Token-2022 mint",
    );
  }
  const decoded = decodeAccount(() => unpackMint(mint, info, info.owner));
  if (!decoded.isInitialized)
    throw new PumpProjectError(
      "invalid_pump_state",
      "Pair mint is not initialized",
    );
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
    throw new PumpProjectError(
      "invalid_pump_state",
      "Invalid PumpSwap pool or LP mint address",
    );
  }
  return pool;
}

function readPool(address: PublicKey, info: AccountInfo<Buffer>) {
  if (!info.owner.equals(PUMP_AMM_PROGRAM_ID))
    throw new PumpProjectError(
      "invalid_pump_state",
      "Invalid PumpSwap pool owner",
    );
  return verifyPumpSwapPool(
    address,
    decodeAccount(() => PUMP_AMM_SDK.decodePool(info)),
  );
}

export async function inspectPumpProject(
  connection: Connection,
  mint: PublicKey,
  minContextSlot = 0,
) {
  const curve = bondingCurvePda(mint);
  const sharing = feeSharingConfigPda(mint);
  const {
    context: first,
    value: [mintInfo, curveInfo, sharingInfo],
  } = await connection.getMultipleAccountsInfoAndContext(
    [mint, curve, sharing],
    { commitment: "finalized", minContextSlot },
  );
  if (!Number.isSafeInteger(first.slot) || first.slot < minContextSlot)
    throw new Error("Pump creator snapshot is stale");
  if (!curveInfo?.owner.equals(PUMP_PROGRAM_ID))
    throw new PumpProjectError(
      "unverified_mint",
      "Mint is not a verified Pump.fun coin",
    );
  const base = readMint(mint, mintInfo);
  const bondingCurve = decodeAccount(() =>
    PUMP_SDK.decodeBondingCurve(curveInfo),
  );
  const quoteMint = normalizeQuoteMint(bondingCurve.quoteMint);
  if (quoteMint.equals(mint))
    throw new PumpProjectError(
      "invalid_pump_state",
      "Pump.fun coin has an invalid quote mint",
    );
  if (
    bondingCurve.isHolderReward ||
    bondingCurve.isCashbackCoin ||
    bondingCurve.isMayhemMode
  ) {
    throw new PumpProjectError(
      "unsupported_fee_mode",
      "Only standard Pump.fun creator-fee modes are eligible",
    );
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
  if (!Number.isSafeInteger(context.slot) || context.slot < first.slot)
    throw new Error("Pump asset snapshot is stale");
  const quote = native
    ? { mint: quoteMint, tokenProgram: TOKEN_PROGRAM_ID, decimals: 9 }
    : readMint(quoteMint, quoteInfo);
  const decodedPool = poolInfo ? readPool(pool, poolInfo) : null;
  if (
    decodedPool &&
    (!decodedPool.baseMint.equals(mint) ||
      !decodedPool.quoteMint.equals(quoteMint))
  ) {
    throw new PumpProjectError(
      "invalid_pump_state",
      "Invalid canonical PumpSwap pool pair",
    );
  }
  if (sharingInfo && !sharingInfo.owner.equals(PUMP_FEE_PROGRAM_ID))
    throw new PumpProjectError(
      "invalid_pump_state",
      "Invalid Pump fee-sharing account owner",
    );
  const config = sharingInfo
    ? decodeAccount(() => PUMP_SDK.decodeSharingConfig(sharingInfo))
    : null;
  if (
    config &&
    (!config.mint.equals(mint) ||
      !bondingCurve.creator.equals(sharing) ||
      (decodedPool && !decodedPool.coinCreator.equals(sharing)))
  ) {
    throw new PumpProjectError(
      "invalid_pump_state",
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
    stateSlot: first.slot,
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
  if (!value)
    throw new PumpProjectError(
      "invalid_pump_state",
      "PumpSwap pool does not exist",
    );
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
