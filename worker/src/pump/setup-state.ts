import { isSharingConfigEditable } from "@pump-fun/pump-sdk";
import { PublicKey } from "@solana/web3.js";
import type { PumpProject } from "./project.ts";

export function feeSetupState(project: PumpProject) {
  if (project.phase === "migrating")
    return { status: "canonical_pool_missing" } as const;

  const { config, bondingCurve, decodedPool } = project;
  if (config) {
    if (config.version !== 1 && config.version !== 2)
      return { status: "unsupported_config" } as const;
    if (!isSharingConfigEditable({ sharingConfig: config })) {
      return { status: "sharing_locked" } as const;
    }
  }
  const authority = config?.admin ?? bondingCurve.creator;
  if (
    authority.equals(PublicKey.default) ||
    !PublicKey.isOnCurve(authority.toBytes()) ||
    (!config && decodedPool && !decodedPool.coinCreator.equals(authority))
  ) {
    return { status: "creator_authority_unavailable" } as const;
  }
  return {
    status: "setup_available",
    nextStep: config ? "lock" : "create",
    authority,
  } as const;
}
