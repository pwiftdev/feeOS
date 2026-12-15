import type { Connection, PublicKey } from "@solana/web3.js";
import { inspectPumpProject, type PumpProject } from "./project.ts";
import { feeSetupState } from "./setup-state.ts";

export function describePumpAsset(asset: PumpProject["quote"]) {
  return {
    mint: asset.mint.toBase58(),
    tokenProgram: asset.tokenProgram.toBase58(),
    decimals: asset.decimals,
  };
}

export function describePumpProject(
  project: PumpProject,
  proposedCreator?: PublicKey,
) {
  const { mint, phase, slot, quote, config, decodedPool, bondingCurve } =
    project;
  const state = feeSetupState(project);
  const creatorMismatch =
    state.status === "setup_available" &&
    proposedCreator !== undefined &&
    !proposedCreator.equals(state.authority);
  const setup =
    state.status === "setup_available"
      ? {
          status: creatorMismatch ? "creator_mismatch" : state.status,
          authority: state.authority.toBase58(),
          nextStep: creatorMismatch ? null : state.nextStep,
          irreversible: !creatorMismatch && state.nextStep === "lock",
        }
      : state;
  return {
    mint: mint.toBase58(),
    phase,
    slot,
    quoteMint: quote.mint.toBase58(),
    quoteTokenProgram: quote.tokenProgram.toBase58(),
    quoteDecimals: quote.decimals,
    creator: bondingCurve.creator.toBase58(),
    pool: decodedPool ? project.pool.toBase58() : null,
    feeSharing: config && {
      version: config.version,
      admin: config.admin.toBase58(),
      locked: config.version === 1 || config.adminRevoked,
      shareholders: config.shareholders.map(({ address, shareBps }) => ({
        address: address.toBase58(),
        shareBps,
      })),
    },
    setup,
  };
}

export async function inspectPumpPreflight(
  connection: Connection,
  mint: PublicKey,
  proposedCreator?: PublicKey,
) {
  return describePumpProject(
    await inspectPumpProject(connection, mint),
    proposedCreator,
  );
}
