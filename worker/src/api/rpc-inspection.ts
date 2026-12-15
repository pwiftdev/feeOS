import type { PublicKey } from "@solana/web3.js";
import type { describePumpProject } from "../pump/preflight.ts";
import { PumpProjectError } from "../pump/project.ts";
import { ApiError } from "./http.ts";

export type InspectProject = (
  mint: PublicKey,
  creator?: PublicKey,
) => Promise<ReturnType<typeof describePumpProject>>;

export function limitInspection(
  inspect: InspectProject,
  run: RpcGate,
): InspectProject {
  return (mint, creator) =>
    run(async () => {
      try {
        return await inspect(mint, creator);
      } catch (error) {
        if (error instanceof PumpProjectError)
          throw new ApiError(422, error.code);
        throw new ApiError(502, "rpc_unavailable");
      }
    });
}

export type RpcGate = <T>(task: () => Promise<T>) => Promise<T>;

export function createRpcGate(maxInFlight: number): RpcGate {
  let inFlight = 0;
  return async (task) => {
    if (inFlight >= maxInFlight) throw new ApiError(503, "busy");
    inFlight++;
    try {
      return await task();
    } finally {
      inFlight--;
    }
  };
}
