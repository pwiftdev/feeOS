import assert from "node:assert/strict";
import { test } from "node:test";
import {
  NATIVE_MINT,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { Keypair, PublicKey } from "@solana/web3.js";
import {
  allocateFeeProfile,
  compileFeeProfile,
  FEE_STRATEGY_ID,
  readFeeProfile,
  type FeeStrategyPlan,
} from "../src/workflows/fee-profile.ts";
import {
  allocateWorkflow,
  compileWorkflow,
  type CompiledWorkflow,
} from "../src/workflows/index.ts";
import { USDC_MINT } from "../src/workflows/plan.ts";

function address(seed: number) {
  return Keypair.fromSeed(Buffer.alloc(32, seed)).publicKey.toBase58();
}

function poolAddress(name: string) {
  return PublicKey.findProgramAddressSync(
    [Buffer.from(name)],
    TOKEN_PROGRAM_ID,
  )[0].toBase58();
}

const mint = address(1);
const revenueWallet = address(2);
const quote = address(3);
const treasuryWallet = address(4);
const explicitPool = poolAddress("fee-profile-fixture");
const verifiedProject = {
  mint,
  quoteMint: quote,
  quoteTokenProgram: TOKEN_2022_PROGRAM_ID.toBase58(),
  quoteDecimals: 6,
  observedSlot: 40,
};
const config = {
  FEEOS_FIRST_PARTY_MINT: mint,
  FEEOS_FIRST_PARTY_TREASURY: treasuryWallet,
};

function profile(env: Readonly<Record<string, string | undefined>> = config) {
  const configured = readFeeProfile(env);
  assert(configured);
  return configured;
}

function budgets(plan: FeeStrategyPlan, units: string | bigint) {
  const { legs } = allocateFeeProfile(plan, units);
  return [
    legs.buybackBurn.quoteBudgetBaseUnits,
    legs.treasury.quoteBudgetBaseUnits,
    legs.liquidity.quoteBudgetBaseUnits,
  ];
}

test("$FEE is unconfigured until a mint and a dedicated treasury wallet are set", () => {
  assert.equal(readFeeProfile({}), null);
  assert.deepEqual(readFeeProfile(config), { mint, treasuryWallet });
  assert.throws(
    () => readFeeProfile({ FEEOS_FIRST_PARTY_MINT: mint }),
    /Set FEEOS_FIRST_PARTY_MINT/,
  );
  assert.throws(
    () => readFeeProfile({ FEEOS_FIRST_PARTY_TREASURY: treasuryWallet }),
    /Set FEEOS_FIRST_PARTY_MINT/,
  );
  assert.throws(
    () => readFeeProfile({ FEEOS_FIRST_PARTY_POOL: explicitPool }),
    /Set FEEOS_FIRST_PARTY_MINT/,
  );
  for (const invalid of [
    "$FEE",
    PublicKey.default.toBase58(),
    NATIVE_MINT.toBase58(),
    ` ${mint}`,
  ]) {
    assert.throws(
      () => readFeeProfile({ ...config, FEEOS_FIRST_PARTY_MINT: invalid }),
      /canonical \$FEE mint/,
    );
  }
  for (const invalid of [
    "treasury",
    mint,
    USDC_MINT,
    NATIVE_MINT.toBase58(),
    explicitPool,
  ]) {
    assert.throws(
      () => readFeeProfile({ ...config, FEEOS_FIRST_PARTY_TREASURY: invalid }),
      /treasury wallet/,
    );
  }
  assert.throws(
    () => readFeeProfile({ ...config, FEEOS_FIRST_PARTY_POOL: treasuryWallet }),
    /explicit PumpSwap pool/,
  );
});

test("$FEE defines buyback and burn, the USDC treasury and liquidity budgets for the verified quote", () => {
  for (const project of [
    verifiedProject,
    {
      ...verifiedProject,
      quoteMint: NATIVE_MINT.toBase58(),
      quoteTokenProgram: TOKEN_PROGRAM_ID.toBase58(),
      quoteDecimals: 9,
    },
    {
      ...verifiedProject,
      quoteMint: USDC_MINT,
      quoteTokenProgram: TOKEN_PROGRAM_ID.toBase58(),
      quoteDecimals: 6,
    },
  ]) {
    const { graph, plan } = compileFeeProfile(
      profile(),
      project,
      revenueWallet,
    );
    assert.equal(plan.strategyId, FEE_STRATEGY_ID);
    assert.equal(plan.quoteMint, project.quoteMint);
    assert.equal(plan.quoteTokenProgram, project.quoteTokenProgram);
    assert.equal(plan.quoteDecimals, project.quoteDecimals);
    assert.deepEqual(plan.poolPolicy, { kind: "canonical" });
    assert.equal(graph.strategyId, FEE_STRATEGY_ID);
    const preview = allocateFeeProfile(plan, 100000n);
    assert.deepEqual(preview.legs.buybackBurn, {
      basisPoints: 2000,
      quoteBudgetBaseUnits: "20000",
      burnMint: mint,
    });
    assert.deepEqual(preview.legs.treasury, {
      basisPoints: 2000,
      quoteBudgetBaseUnits: "20000",
      destinationMint: USDC_MINT,
      destinationWallet: treasuryWallet,
      action:
        project.quoteMint === USDC_MINT ? "transfer_usdc" : "swap_to_usdc",
    });
    assert.deepEqual(preview.legs.liquidity, {
      basisPoints: 6000,
      quoteBudgetBaseUnits: "60000",
      poolPolicy: { kind: "canonical" },
      maxQuoteForFeeAcquisitionBaseUnits: "30000",
      minQuoteRemainingBaseUnits: "30000",
    });
    assert.throws(
      () => allocateWorkflow(plan as unknown as CompiledWorkflow, 100000n),
      /workflow plan version is unsupported/i,
    );
    assert.throws(
      () =>
        compileWorkflow(graph, {
          ...project,
          projectMint: project.mint,
          projectWallet: revenueWallet,
        }),
      /workflow/i,
    );
  }
});

test("$FEE rejects mint and treasury substitutions and changed saved economic terms", () => {
  const feeProfile = profile();
  assert.throws(
    () =>
      compileFeeProfile(
        feeProfile,
        { ...verifiedProject, mint: address(5) },
        revenueWallet,
      ),
    /does not match FEEOS_FIRST_PARTY_MINT/,
  );
  assert.throws(
    () =>
      compileFeeProfile(
        { ...feeProfile, treasuryWallet: revenueWallet },
        verifiedProject,
        revenueWallet,
      ),
    /vault address/,
  );
  assert.throws(
    () =>
      compileFeeProfile(
        { ...feeProfile, treasuryWallet: quote },
        verifiedProject,
        revenueWallet,
      ),
    /quote mint/,
  );
  const { plan } = compileFeeProfile(
    feeProfile,
    verifiedProject,
    revenueWallet,
  );
  for (const patch of [
    { treasuryWallet: address(6) },
    { quoteDecimals: 7 },
    { treasuryAction: "transfer_usdc" },
    { liquidityPurchaseBasisPoints: 6000 },
    {
      legs: [{ id: "buyback_burn", basisPoints: 2500 }, ...plan.legs.slice(1)],
    },
  ]) {
    assert.throws(
      () => allocateFeeProfile({ ...plan, ...patch } as FeeStrategyPlan, "10"),
      /strategy hash/,
    );
  }
});

test("$FEE requires fresh evidence for a configured explicit PumpSwap pool", () => {
  const feeProfile = profile({
    ...config,
    FEEOS_FIRST_PARTY_POOL: explicitPool,
  });
  const evidence = {
    address: explicitPool,
    baseMint: quote,
    quoteMint: mint,
    slot: 44,
  };
  const error = /fresh verification of the configured PumpSwap pool/;
  assert.throws(
    () => compileFeeProfile(feeProfile, verifiedProject, revenueWallet),
    error,
  );
  for (const patch of [
    { slot: 39 },
    { slot: 40.1 },
    { address: poolAddress("another-pool") },
    { baseMint: address(6) },
    { quoteMint: quote },
  ]) {
    assert.throws(
      () =>
        compileFeeProfile(feeProfile, verifiedProject, revenueWallet, {
          ...evidence,
          ...patch,
        }),
      error,
    );
  }
  const { plan } = compileFeeProfile(
    feeProfile,
    verifiedProject,
    revenueWallet,
    evidence,
  );
  assert.deepEqual(plan.poolPolicy, {
    kind: "explicit",
    address: evidence.address,
    baseMint: quote,
    quoteMint: mint,
  });
  assert.equal(
    plan.planHash,
    compileFeeProfile(feeProfile, verifiedProject, revenueWallet, {
      ...evidence,
      slot: 45,
    }).plan.planHash,
  );
  assert.notEqual(
    plan.planHash,
    compileFeeProfile(profile(), verifiedProject, revenueWallet).plan.planHash,
  );

  const reordered = {
    ...plan,
    poolPolicy: {
      address: explicitPool,
      quoteMint: mint,
      baseMint: quote,
      kind: "explicit" as const,
    },
  };
  assert.deepEqual(
    allocateFeeProfile(reordered, "100"),
    allocateFeeProfile(plan, "100"),
  );
});

test("$FEE allocates every quote unit deterministically from dust to the u64 limit", () => {
  const { plan } = compileFeeProfile(profile(), verifiedProject, revenueWallet);
  assert.deepEqual(budgets(plan, "0"), ["0", "0", "0"]);
  assert.deepEqual(budgets(plan, "1"), ["0", "0", "1"]);
  assert.deepEqual(budgets(plan, "2"), ["1", "0", "1"]);
  assert.deepEqual(budgets(plan, "3"), ["1", "0", "2"]);
  assert.deepEqual(budgets(plan, "4"), ["1", "1", "2"]);
  assert.deepEqual(budgets(plan, "5"), ["1", "1", "3"]);
  const max = (1n << 64n) - 1n;
  const { legs, totalBaseUnits } = allocateFeeProfile(plan, max);
  assert.equal(totalBaseUnits, max.toString());
  assert.equal(
    budgets(plan, max).reduce((sum, units) => sum + BigInt(units), 0n),
    max,
  );
  assert.equal(
    BigInt(legs.liquidity.maxQuoteForFeeAcquisitionBaseUnits) +
      BigInt(legs.liquidity.minQuoteRemainingBaseUnits),
    BigInt(legs.liquidity.quoteBudgetBaseUnits),
  );
  for (const invalid of ["-1", "1.0", "01", "1e9", max + 1n]) {
    assert.throws(() => allocateFeeProfile(plan, invalid), /amount/i);
  }
});
