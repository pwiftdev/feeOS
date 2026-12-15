import { OnlinePumpSdk } from "@pump-fun/pump-sdk";
import {
  getTokenMetadata,
  NATIVE_MINT,
  TOKEN_2022_PROGRAM_ID,
} from "@solana/spl-token";
import { type Connection, PublicKey } from "@solana/web3.js";
import { inspectPumpProject, PumpProjectError } from "../pump/project.ts";

const METADATA_PROGRAM = new PublicKey(
  "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s",
);

function cleanText(value: string, max: number) {
  return value.replace(/\u0000/g, "").replace(/[\u0001-\u001f<>]/g, "").trim().slice(0, max);
}

// Metaplex metadata: key(1) update_authority(32) mint(32) name(4+n) symbol(4+n)
function readMetaplex(data: Buffer) {
  let offset = 65;
  const read = () => {
    const length = data.readUInt32LE(offset);
    if (length > 200) throw new Error("bad length");
    const text = data.subarray(offset + 4, offset + 4 + length).toString("utf8");
    offset += 4 + length;
    return text;
  };
  const name = read();
  const symbol = read();
  return { name, symbol };
}

async function readNameSymbol(
  connection: Connection,
  mint: PublicKey,
  tokenProgram: PublicKey,
) {
  try {
    if (tokenProgram.equals(TOKEN_2022_PROGRAM_ID)) {
      const meta = await getTokenMetadata(connection, mint, "confirmed");
      if (meta) return { name: meta.name, symbol: meta.symbol };
    }
    const [pda] = PublicKey.findProgramAddressSync(
      [Buffer.from("metadata"), METADATA_PROGRAM.toBytes(), mint.toBytes()],
      METADATA_PROGRAM,
    );
    const info = await connection.getAccountInfo(pda, "confirmed");
    if (info?.owner.equals(METADATA_PROGRAM)) return readMetaplex(info.data);
  } catch {
    // Name and symbol are cosmetic; the coin is still verified on-chain.
  }
  return { name: "", symbol: "" };
}

export type CoinMode = "direct" | "fee_sharing";

export async function describeCoin(connection: Connection, mint: PublicKey) {
  const project = await inspectPumpProject(connection, mint);
  const mode: CoinMode = project.config ? "fee_sharing" : "direct";
  const creator = project.bondingCurve.creator;
  const meta = await readNameSymbol(connection, mint, project.base.tokenProgram);
  return {
    project,
    summary: {
      mint: mint.toBase58(),
      name: cleanText(meta.name, 48),
      symbol: cleanText(meta.symbol, 16),
      creator: creator.toBase58(),
      mode,
      phase: project.phase,
      graduated: project.phase === "pumpswap",
      pool: project.decodedPool ? project.pool.toBase58() : null,
      quoteMint: project.quote.mint.toBase58(),
      solQuote: project.quote.mint.equals(NATIVE_MINT),
      decimals: project.base.decimals,
      shareholders:
        project.config?.shareholders.map((s) => ({
          address: s.address.toBase58(),
          bps: s.shareBps,
        })) ?? [],
    },
  };
}

export type CoinSummary = Awaited<ReturnType<typeof describeCoin>>["summary"];

// SOL creator fees waiting for a creator across Pump (bonding curve) and PumpSwap.
// Pump keeps one vault per creator wallet, so this covers every coin that wallet created.
export async function claimableLamports(
  connection: Connection,
  creator: PublicKey,
) {
  const balance = await new OnlinePumpSdk(
    connection,
  ).getCreatorVaultBalanceBothPrograms(creator);
  return BigInt(balance.toString());
}

// Why a wallet cannot route a coin's fees with feeOS, or null when it can.
export function routeBlocker(summary: CoinSummary, wallet: string) {
  if (!summary.solQuote) return "non_sol_quote";
  if (summary.mode !== "direct") return "fee_sharing_coin";
  if (summary.creator !== wallet) return "not_creator";
  return null;
}

export { PumpProjectError };
