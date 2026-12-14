import { Connection, PublicKey } from "@solana/web3.js";
import { inspectPumpProject } from "../src/pump/project.ts";
import { MAINNET_GENESIS_HASH } from "../src/solana/chain.ts";

const mint = process.argv[2];
const endpoint = process.env.FEEOS_SOLANA_RPC_URL;
if (!mint || !endpoint) {
  console.error(
    "Set FEEOS_SOLANA_RPC_URL and run npm run pump:inspect -- <mint>",
  );
  process.exitCode = 1;
} else {
  try {
    const connection = new Connection(endpoint, {
      commitment: "finalized",
      disableRetryOnRateLimit: true,
      fetch: (url, options) =>
        fetch(url, { ...options, signal: AbortSignal.timeout(8_000) }),
    });
    if ((await connection.getGenesisHash()) !== MAINNET_GENESIS_HASH)
      throw new Error("RPC endpoint must be Solana mainnet");
    const project = await inspectPumpProject(connection, new PublicKey(mint));
    console.log(
      JSON.stringify(
        {
          mint: project.mint.toBase58(),
          phase: project.phase,
          slot: project.slot,
          quoteMint: project.quote.mint.toBase58(),
          quoteTokenProgram: project.quote.tokenProgram.toBase58(),
          quoteDecimals: project.quote.decimals,
          creator: project.bondingCurve.creator.toBase58(),
          pool: project.decodedPool ? project.pool.toBase58() : null,
          feeSharing: project.config && {
            admin: project.config.admin.toBase58(),
            locked: project.config.adminRevoked,
            shareholders: project.config.shareholders.map(
              ({ address, shareBps }) => ({
                address: address.toBase58(),
                shareBps,
              }),
            ),
          },
        },
        null,
        2,
      ),
    );
  } catch (error) {
    console.error(
      String(error instanceof Error ? error.message : error).replace(
        /https?:\/\/[^\s"'<>]+/g,
        "[RPC endpoint]",
      ),
    );
    process.exitCode = 1;
  }
}
