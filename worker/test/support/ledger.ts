import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import { Keypair } from "@solana/web3.js";
import bs58 from "bs58";
import type { Pool } from "pg";
import { PostgresActivationStore } from "../../src/db/activation.ts";
import type { FinalizedFeeCredit } from "../../src/db/ledger.ts";
import { PostgresProjectStore } from "../../src/db/projects.ts";
import { makeCompiledPlan } from "../../src/workflows/plan.ts";

export const freshKey = () => Keypair.generate().publicKey.toBase58();
export const signature = () => bs58.encode(randomBytes(64));

export async function activateProject(
  pool: Pool,
  {
    revenueWallet = freshKey(),
    recipientWallet = freshKey(),
    quoteMint = freshKey(),
    quoteTokenProgram = TOKEN_2022_PROGRAM_ID.toBase58(),
    quoteDecimals = 6,
  }: {
    revenueWallet?: string;
    recipientWallet?: string;
    quoteMint?: string;
    quoteTokenProgram?: string;
    quoteDecimals?: number;
  } = {},
) {
  const projects = new PostgresProjectStore(pool);
  const activations = new PostgresActivationStore(pool);
  const mint = freshKey();
  const ownerWallet = freshKey();
  const slot = 100;
  await projects.submitApplication({
    mint,
    quoteMint,
    quoteTokenProgram,
    quoteDecimals,
    ownerWallet,
    observedSlot: slot - 1,
  });
  assert(
    await projects.reviewProject({
      mint,
      decision: "approved",
      observedSlot: slot - 1,
    }),
  );
  assert.equal(
    await activations.registerWallet(
      mint,
      ownerWallet,
      revenueWallet,
      signature(),
    ),
    "registered",
  );
  const plan = makeCompiledPlan(
    { projectMint: mint, quoteMint, quoteTokenProgram, quoteDecimals },
    [{ address: recipientWallet, basisPoints: 10_000 }],
  );
  const draftFields = {
    mint,
    ownerWallet,
    graph: { nodes: [], edges: [] },
    compiledPlan: plan,
    compiledHash: plan.planHash,
  };
  assert.equal(
    (await projects.saveDraft({ ...draftFields, expectedVersion: 0 })).status,
    "saved",
  );
  assert(
    await activations.activate({
      mint,
      ownerWallet,
      revenueWallet,
      draftVersion: 1,
      verifiedSlot: slot,
      compiledHash: plan.planHash,
    }),
  );
  const credit = (amountBaseUnits: string): FinalizedFeeCredit => ({
    mint,
    quoteMint,
    quoteTokenProgram,
    revenueWallet,
    signature: signature(),
    slot,
    amountBaseUnits,
  });
  return { mint, credit, plan, projects, draftFields, revenueWallet };
}
