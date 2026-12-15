import { NATIVE_MINT, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { PublicKey } from "@solana/web3.js";
import {
  allocateFeeProfile,
  compileFeeProfile,
  readFeeProfile,
} from "../src/workflows/fee-profile.ts";
import { parseQuoteAmount } from "../src/workflows/index.ts";

const usage =
  "Use fee:strategy -- preview <decimal fee amount> or fee:strategy -- demo <base units>";

function demo(amount: string) {
  const mint = "9gA2c5fS3UPVEF6GoABaofiBZk7rskx13vyLZgBtMaFV";
  const treasuryWallet = "3mT7dJMX4drayss1YL4R9LonddbD1ypxhsu2WiAHJe47";
  const { graph, plan } = compileFeeProfile(
    { mint, treasuryWallet },
    {
      mint,
      quoteMint: NATIVE_MINT.toBase58(),
      quoteTokenProgram: TOKEN_PROGRAM_ID.toBase58(),
      quoteDecimals: 9,
    },
  );
  return {
    mode: "demo",
    projectMint: mint,
    phase: "demo",
    pool: { status: "fixture", address: null, verifiedSlot: null },
    graph,
    allocation: allocateFeeProfile(plan, amount),
  };
}

async function preview(amount: string) {
  const profile = readFeeProfile(process.env);
  if (!profile)
    throw new Error(
      "Set FEEOS_FIRST_PARTY_MINT and FEEOS_FIRST_PARTY_TREASURY after the $FEE launch",
    );
  const endpoint = process.env.FEEOS_SOLANA_RPC_URL;
  if (!endpoint)
    throw new Error("Set FEEOS_SOLANA_RPC_URL in the operator environment");

  const { connectToSolanaMainnet } =
    await import("../src/solana/connection.ts");
  const { inspectPumpProject, inspectPumpSwapPool, PumpProjectError } =
    await import("../src/pump/project.ts");
  const connection = await connectToSolanaMainnet(endpoint).catch(() => {
    throw new Error("Could not verify the configured Solana mainnet RPC");
  });
  const project = await inspectPumpProject(
    connection,
    new PublicKey(profile.mint),
  ).catch((error: unknown) => {
    if (error instanceof PumpProjectError) throw error;
    throw new Error("Could not load finalized Pump.fun project data");
  });
  const pool = profile.poolAddress
    ? await inspectPumpSwapPool(
        connection,
        new PublicKey(profile.poolAddress),
        project.slot,
      ).catch((error: unknown) => {
        if (error instanceof PumpProjectError) throw error;
        throw new Error(
          "Could not load the configured finalized PumpSwap pool",
        );
      })
    : null;
  const { graph, plan } = compileFeeProfile(
    profile,
    {
      mint: project.mint.toBase58(),
      quoteMint: project.quote.mint.toBase58(),
      quoteTokenProgram: project.quote.tokenProgram.toBase58(),
      quoteDecimals: project.quote.decimals,
      observedSlot: project.slot,
    },
    undefined,
    pool && profile.poolAddress
      ? {
          address: profile.poolAddress,
          baseMint: pool.pool.baseMint.toBase58(),
          quoteMint: pool.pool.quoteMint.toBase58(),
          slot: pool.slot,
        }
      : undefined,
  );
  const configuredPool =
    profile.poolAddress ??
    (project.decodedPool ? project.pool.toBase58() : null);
  const poolStatus = configuredPool
    ? "verified"
    : project.phase === "migrating"
      ? "awaiting_migration"
      : "awaiting_graduation";
  return {
    mode: "mainnet_preview",
    projectMint: plan.projectMint,
    phase: project.phase,
    projectVerifiedSlot: project.slot,
    pool: {
      status: poolStatus,
      address: configuredPool,
      verifiedSlot: pool?.slot ?? (project.decodedPool ? project.slot : null),
    },
    graph,
    allocation: allocateFeeProfile(
      plan,
      parseQuoteAmount(amount, plan.quoteDecimals),
    ),
  };
}

async function run([command, amount, ...rest]: string[]) {
  if (amount === undefined || rest.length > 0) throw new Error(usage);
  if (command === "demo") return demo(amount);
  if (command === "preview") return preview(amount);
  throw new Error(usage);
}

try {
  const output = await run(process.argv.slice(2));
  console.log(JSON.stringify(output, null, 2));
} catch (error) {
  console.error(
    error instanceof Error ? error.message : "The $FEE preview failed",
  );
  process.exitCode = 1;
}
