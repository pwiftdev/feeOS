// Builds a feeOS run for a Pump.fun coin's creator and simulates each transaction
// on mainnet without signing anything. Usage:
//   node --no-addons scripts/router-simulate.ts <mint> [legs-json]
// Later steps spend SOL the claim delivers, so they are simulated against the
// creator's current balance and can fail when that balance is low.
import { PublicKey, VersionedTransaction } from "@solana/web3.js";
import { describeCoin, claimableLamports } from "../src/router/coin.ts";
import { parseLegs } from "../src/router/legs.ts";
import { planRun } from "../src/router/plan.ts";
import { connectToSolanaMainnet } from "../src/solana/connection.ts";

const [mint, legsJson] = process.argv.slice(2);
const endpoint = process.env.FEEOS_SOLANA_RPC_URL;
if (!mint || !endpoint) {
  console.error("Usage: FEEOS_SOLANA_RPC_URL=... router-simulate.ts <mint> [legs-json]");
  process.exit(1);
}
const connection = await connectToSolanaMainnet(endpoint);
const { summary } = await describeCoin(connection, new PublicKey(mint));
console.log("coin", summary);
const creator = summary.creator;
console.log("claimable lamports", (await claimableLamports(connection, new PublicKey(creator))).toString());
const legs = parseLegs(
  legsJson
    ? JSON.parse(legsJson)
    : [
        { type: "wallet", label: "Team", address: "3mT7dJMX4drayss1YL4R9LonddbD1ypxhsu2WiAHJe47", bps: 2000 },
        { type: "buyback_burn", bps: 2000 },
        { type: "usdc", label: "Treasury", address: "3mT7dJMX4drayss1YL4R9LonddbD1ypxhsu2WiAHJe47", bps: 2000 },
        { type: "liquidity", bps: 2000 },
      ],
  creator,
);
const plan = await planRun(connection, { wallet: creator, mint, legs });
console.log(
  "allocations",
  plan.allocations.map((a) => ({ type: a.leg.type, lamports: a.lamports.toString(), skipped: a.skipped })),
);
for (const tx of plan.transactions) {
  const transaction = VersionedTransaction.deserialize(Buffer.from(tx.transaction, "base64"));
  const result = await connection.simulateTransaction(transaction, {
    sigVerify: false,
    replaceRecentBlockhash: true,
    commitment: "confirmed",
  });
  console.log(`\n[${tx.kind}] ${tx.description}`);
  console.log("  size", transaction.serialize().length, "bytes; details", tx.details);
  console.log("  simulation", result.value.err ? `ERROR ${JSON.stringify(result.value.err)}` : "ok", "units", result.value.unitsConsumed);
  if (result.value.err) console.log("  logs", result.value.logs?.slice(-8).join("\n        "));
}
