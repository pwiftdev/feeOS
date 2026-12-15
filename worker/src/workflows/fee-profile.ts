import { createHash } from "node:crypto";
import { NATIVE_MINT } from "@solana/spl-token";
import { PublicKey } from "@solana/web3.js";
import {
  BASIS_POINTS,
  canonicalAddress,
  checkedAsset,
  checkedRecipients,
  parseQuoteAmount,
  USDC_MINT,
  WorkflowValidationError,
  type WorkflowContext,
} from "./plan.ts";

export const FEE_STRATEGY_ID = "feeos-fee-v1";
const liquidityPurchaseBasisPoints = 5_000;
const budgetShares = Object.freeze([
  Object.freeze({ id: "buyback_burn", basisPoints: 2_000 }),
  Object.freeze({ id: "treasury_usdc", basisPoints: 2_000 }),
  Object.freeze({ id: "liquidity", basisPoints: 6_000 }),
] as const);

export interface FeeProfile {
  readonly mint: string;
  readonly treasuryWallet: string;
  readonly poolAddress?: string;
}

export interface VerifiedFeeProfilePool {
  readonly address: string;
  readonly baseMint: string;
  readonly quoteMint: string;
  readonly slot: number;
}

type VerifiedProject = Omit<
  WorkflowContext,
  "projectMint" | "projectWallet" | "recipients"
> & {
  readonly mint: string;
  readonly observedSlot?: number;
};

type PoolPolicy =
  | { readonly kind: "canonical" }
  | (Readonly<Omit<VerifiedFeeProfilePool, "slot">> & {
      readonly kind: "explicit";
    });

type Asset = Pick<
  WorkflowContext,
  "projectMint" | "quoteMint" | "quoteTokenProgram" | "quoteDecimals"
>;

export interface FeeStrategyPlan extends Asset {
  readonly strategyId: typeof FEE_STRATEGY_ID;
  readonly treasuryWallet: string;
  readonly treasuryMint: typeof USDC_MINT;
  readonly treasuryAction: "transfer_usdc" | "swap_to_usdc";
  readonly poolPolicy: PoolPolicy;
  readonly liquidityPurchaseBasisPoints: number;
  readonly legs: typeof budgetShares;
  readonly planHash: string;
}

function validPoolAddress(address: string, mint: string, treasury: string) {
  const key = canonicalAddress(address);
  return Boolean(
    key &&
    ![mint, treasury, USDC_MINT].includes(address) &&
    !key.equals(PublicKey.default) &&
    !key.equals(NATIVE_MINT) &&
    !PublicKey.isOnCurve(key.toBytes()),
  );
}

export function readFeeProfile(
  env: Readonly<Record<string, string | undefined>>,
): FeeProfile | null {
  const {
    FEEOS_FIRST_PARTY_MINT: mint,
    FEEOS_FIRST_PARTY_TREASURY: treasuryWallet,
    FEEOS_FIRST_PARTY_POOL: poolAddress,
  } = env;
  if (
    mint === undefined &&
    treasuryWallet === undefined &&
    poolAddress === undefined
  )
    return null;
  if (!mint || !treasuryWallet)
    throw new WorkflowValidationError(
      "Set FEEOS_FIRST_PARTY_MINT and FEEOS_FIRST_PARTY_TREASURY to enable the $FEE strategy",
    );
  const mintKey = canonicalAddress(mint);
  if (
    !mintKey ||
    mintKey.equals(PublicKey.default) ||
    mintKey.equals(NATIVE_MINT) ||
    mint === USDC_MINT
  )
    throw new WorkflowValidationError(
      "FEEOS_FIRST_PARTY_MINT must be the canonical $FEE mint address",
    );
  const treasuryKey = canonicalAddress(treasuryWallet);
  if (
    !treasuryKey ||
    treasuryKey.equals(mintKey) ||
    treasuryKey.equals(PublicKey.default) ||
    treasuryKey.equals(NATIVE_MINT) ||
    treasuryWallet === USDC_MINT ||
    !PublicKey.isOnCurve(treasuryKey.toBytes())
  )
    throw new WorkflowValidationError(
      "FEEOS_FIRST_PARTY_TREASURY must be a dedicated on-curve USDC treasury wallet",
    );
  if (
    poolAddress !== undefined &&
    !validPoolAddress(poolAddress, mint, treasuryWallet)
  )
    throw new WorkflowValidationError(
      "FEEOS_FIRST_PARTY_POOL must be an explicit PumpSwap pool address",
    );
  return { mint, treasuryWallet, ...(poolAddress ? { poolAddress } : {}) };
}

function checkPoolPair(
  asset: Asset,
  pool: Pick<VerifiedFeeProfilePool, "baseMint" | "quoteMint">,
) {
  const { projectMint, quoteMint } = asset;
  return (
    (pool.baseMint === projectMint && pool.quoteMint === quoteMint) ||
    (pool.baseMint === quoteMint && pool.quoteMint === projectMint)
  );
}

function verifyPoolPolicy(
  configured: string | undefined,
  asset: Asset,
  minimumSlot: number | undefined,
  verified: VerifiedFeeProfilePool | undefined,
): PoolPolicy {
  if (configured === undefined) return { kind: "canonical" };
  if (
    !verified ||
    verified.address !== configured ||
    minimumSlot === undefined ||
    !Number.isSafeInteger(minimumSlot) ||
    minimumSlot < 0 ||
    !Number.isSafeInteger(verified.slot) ||
    verified.slot < minimumSlot ||
    !checkPoolPair(asset, verified)
  )
    throw new WorkflowValidationError(
      "$FEE requires fresh verification of the configured PumpSwap pool and the exact fee-asset pair",
    );
  return {
    kind: "explicit",
    address: verified.address,
    baseMint: verified.baseMint,
    quoteMint: verified.quoteMint,
  };
}

function createPlan(
  asset: Asset,
  treasuryWallet: string,
  poolPolicy: PoolPolicy,
): FeeStrategyPlan {
  if (poolPolicy?.kind === "canonical") {
    poolPolicy = { kind: "canonical" };
  } else if (
    poolPolicy?.kind === "explicit" &&
    validPoolAddress(poolPolicy.address, asset.projectMint, treasuryWallet) &&
    poolPolicy.address !== asset.quoteMint &&
    checkPoolPair(asset, poolPolicy)
  ) {
    const { address, baseMint, quoteMint } = poolPolicy;
    poolPolicy = { kind: "explicit", address, baseMint, quoteMint };
  } else {
    throw new WorkflowValidationError("The $FEE strategy pool is invalid");
  }
  const values: Omit<FeeStrategyPlan, "planHash"> = {
    strategyId: FEE_STRATEGY_ID,
    ...asset,
    treasuryWallet,
    treasuryMint: USDC_MINT,
    treasuryAction:
      asset.quoteMint === USDC_MINT ? "transfer_usdc" : "swap_to_usdc",
    poolPolicy,
    liquidityPurchaseBasisPoints,
    legs: budgetShares,
  };
  return {
    ...values,
    planHash: createHash("sha256").update(JSON.stringify(values)).digest("hex"),
  };
}

function strategyGraph(plan: FeeStrategyPlan) {
  return {
    strategyId: plan.strategyId,
    nodes: [
      {
        id: "pump",
        data: {
          moduleType: "creator_fees",
          sourcePlatform: "Pump.fun",
          token: plan.quoteMint,
        },
      },
      { id: "vault", data: { moduleType: "vault" } },
      { id: "split", data: { moduleType: "split", outputs: plan.legs } },
      {
        id: "buyback_burn",
        data: { moduleType: "buyback_burn", targetMint: plan.projectMint },
      },
      {
        id: "treasury_usdc",
        data: {
          moduleType: plan.treasuryAction,
          address: plan.treasuryWallet,
          targetMint: plan.treasuryMint,
        },
      },
      {
        id: "liquidity",
        data: {
          moduleType: "liquidity",
          token: plan.projectMint,
          quoteMint: plan.quoteMint,
          poolPolicy: plan.poolPolicy,
        },
      },
    ],
    edges: [
      { id: "pump-vault", source: "pump", target: "vault" },
      { id: "vault-split", source: "vault", target: "split" },
      ...plan.legs.map(({ id }) => ({
        id: `split-${id}`,
        source: "split",
        sourceHandle: id,
        target: id,
      })),
    ],
  };
}

export function compileFeeProfile(
  profile: FeeProfile,
  verifiedProject: VerifiedProject,
  revenueWallet?: string,
  verifiedPool?: VerifiedFeeProfilePool,
) {
  if (verifiedProject.mint !== profile.mint)
    throw new WorkflowValidationError(
      "The verified Pump.fun project does not match FEEOS_FIRST_PARTY_MINT",
    );
  const configured = readFeeProfile({
    FEEOS_FIRST_PARTY_MINT: profile.mint,
    FEEOS_FIRST_PARTY_TREASURY: profile.treasuryWallet,
    FEEOS_FIRST_PARTY_POOL: profile.poolAddress,
  });
  if (!configured) throw new WorkflowValidationError("$FEE is unconfigured");
  const asset = checkedAsset({
    ...verifiedProject,
    projectMint: verifiedProject.mint,
  });
  checkedRecipients(
    [{ address: configured.treasuryWallet, basisPoints: BASIS_POINTS }],
    asset,
    revenueWallet,
  );
  const plan = createPlan(
    asset,
    configured.treasuryWallet,
    verifyPoolPolicy(
      configured.poolAddress,
      asset,
      verifiedProject.observedSlot,
      verifiedPool,
    ),
  );
  return { graph: strategyGraph(plan), plan };
}

export function allocateFeeProfile(
  plan: FeeStrategyPlan,
  totalBaseUnits: string | bigint,
) {
  if (plan?.strategyId !== FEE_STRATEGY_ID)
    throw new WorkflowValidationError(
      "The $FEE strategy version is unsupported",
    );
  const asset = checkedAsset(plan);
  const [{ address }] = checkedRecipients(
    [{ address: plan.treasuryWallet, basisPoints: BASIS_POINTS }],
    asset,
  );
  const expected = createPlan(asset, address, plan.poolPolicy);
  if (
    plan.planHash !== expected.planHash ||
    plan.treasuryMint !== expected.treasuryMint ||
    plan.treasuryAction !== expected.treasuryAction ||
    plan.liquidityPurchaseBasisPoints !==
      expected.liquidityPurchaseBasisPoints ||
    !Array.isArray(plan.legs) ||
    plan.legs.length !== expected.legs.length ||
    plan.legs.some(
      (leg, index) =>
        leg?.id !== expected.legs[index].id ||
        leg.basisPoints !== expected.legs[index].basisPoints,
    )
  )
    throw new WorkflowValidationError(
      "The $FEE strategy hash does not match its saved budget",
    );

  const total = parseQuoteAmount(
    typeof totalBaseUnits === "bigint"
      ? totalBaseUnits.toString()
      : totalBaseUnits,
    0,
  );
  const base = BigInt(BASIS_POINTS);
  let remainder = total;
  const portions = expected.legs.map((leg, index) => {
    const product = total * BigInt(leg.basisPoints);
    const units = product / base;
    remainder -= units;
    return { ...leg, units, fraction: Number(product % base), index };
  });
  const ranked = [...portions].sort(
    (a, b) => b.fraction - a.fraction || a.index - b.index,
  );
  for (let index = 0; index < Number(remainder); index++) ranked[index].units++;
  const [buyback, treasury, liquidity] = portions;
  const maxPurchase =
    (liquidity.units * BigInt(expected.liquidityPurchaseBasisPoints)) / base;
  return {
    strategyId: expected.strategyId,
    planHash: expected.planHash,
    quoteMint: expected.quoteMint,
    quoteTokenProgram: expected.quoteTokenProgram,
    quoteDecimals: expected.quoteDecimals,
    totalBaseUnits: total.toString(),
    legs: {
      buybackBurn: {
        basisPoints: buyback.basisPoints,
        quoteBudgetBaseUnits: buyback.units.toString(),
        burnMint: expected.projectMint,
      },
      treasury: {
        basisPoints: treasury.basisPoints,
        quoteBudgetBaseUnits: treasury.units.toString(),
        action: expected.treasuryAction,
        destinationWallet: expected.treasuryWallet,
        destinationMint: expected.treasuryMint,
      },
      liquidity: {
        basisPoints: liquidity.basisPoints,
        quoteBudgetBaseUnits: liquidity.units.toString(),
        poolPolicy: expected.poolPolicy,
        maxQuoteForFeeAcquisitionBaseUnits: maxPurchase.toString(),
        minQuoteRemainingBaseUnits: (liquidity.units - maxPurchase).toString(),
      },
    },
  };
}
