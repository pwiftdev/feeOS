import { PublicKey } from "@solana/web3.js";
import { inspectPumpPreflight } from "../src/pump/preflight.ts";
import { connectToSolanaMainnet } from "../src/solana/connection.ts";

const mint = process.argv[2];
const endpoint = process.env.FEEOS_SOLANA_RPC_URL;
if (!mint || !endpoint) {
  console.error(
    "Set FEEOS_SOLANA_RPC_URL and run npm run pump:inspect -- <mint>",
  );
  process.exitCode = 1;
} else {
  try {
    const address = new PublicKey(mint);
    const connection = await connectToSolanaMainnet(endpoint);
    const result = await inspectPumpPreflight(connection, address);
    console.log(JSON.stringify(result, null, 2));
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
