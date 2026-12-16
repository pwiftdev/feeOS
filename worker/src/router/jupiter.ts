import {
  type AccountMeta,
  PublicKey,
  TransactionInstruction,
} from "@solana/web3.js";

export const USDC_MINT = new PublicKey(
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
);
const SOL_MINT = "So11111111111111111111111111111111111111112";
const JUPITER_PROGRAM = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
const COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111";
const ALLOWED_SETUP_PROGRAMS = new Set([
  COMPUTE_BUDGET,
  "11111111111111111111111111111111",
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
  JUPITER_PROGRAM,
]);

const base = () =>
  (process.env.FEEOS_JUPITER_API ?? "https://lite-api.jup.ag/swap/v1").replace(/\/$/, "");

interface RawInstruction {
  programId: string;
  accounts: { pubkey: string; isSigner: boolean; isWritable: boolean }[];
  data: string;
}

function toInstruction(raw: RawInstruction, user: PublicKey) {
  if (!ALLOWED_SETUP_PROGRAMS.has(raw.programId))
    throw new Error("Swap route uses an unexpected program");
  const keys: AccountMeta[] = raw.accounts.map((account) => {
    const pubkey = new PublicKey(account.pubkey);
    if (account.isSigner && !pubkey.equals(user))
      throw new Error("Swap route needs an unexpected signer");
    return { pubkey, isSigner: account.isSigner, isWritable: account.isWritable };
  });
  return new TransactionInstruction({
    programId: new PublicKey(raw.programId),
    keys,
    data: Buffer.from(raw.data, "base64"),
  });
}

async function call(url: string, init?: RequestInit) {
  const response = await fetch(url, {
    ...init,
    signal: AbortSignal.timeout(6_000),
    redirect: "error",
  });
  if (!response.ok) throw new Error(`Jupiter responded ${response.status}`);
  return (await response.json()) as Record<string, unknown>;
}

export async function jupiterSwapToUsdc(input: {
  user: PublicKey;
  lamports: bigint;
  destination: PublicKey;
  slippageBps: number;
  // Compact routes for transactions that must compile without address lookup tables.
  compact?: boolean;
}) {
  const query = new URLSearchParams({
    inputMint: SOL_MINT,
    outputMint: USDC_MINT.toBase58(),
    amount: input.lamports.toString(),
    slippageBps: String(input.slippageBps),
    restrictIntermediateTokens: "true",
    maxAccounts: input.compact ? "20" : "40",
    ...(input.compact && { onlyDirectRoutes: "true" }),
  });
  const quote = await call(`${base()}/quote?${query}`);
  if (
    quote.inputMint !== SOL_MINT ||
    quote.outputMint !== USDC_MINT.toBase58() ||
    quote.inAmount !== input.lamports.toString() ||
    quote.swapMode !== "ExactIn"
  )
    throw new Error("Unexpected swap quote");
  const built = await call(`${base()}/swap-instructions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      quoteResponse: quote,
      userPublicKey: input.user.toBase58(),
      destinationTokenAccount: input.destination.toBase58(),
      wrapAndUnwrapSol: true,
      dynamicComputeUnitLimit: true,
      prioritizationFeeLamports: {
        priorityLevelWithMaxLamports: { maxLamports: 200_000, priorityLevel: "medium" },
      },
    }),
  });
  const swap = built.swapInstruction as RawInstruction | undefined;
  if (!swap || swap.programId !== JUPITER_PROGRAM)
    throw new Error("Unexpected swap instruction");
  const list = (value: unknown) => (Array.isArray(value) ? (value as RawInstruction[]) : []);
  const computeBudget = list(built.computeBudgetInstructions).map((raw) => {
    if (raw.programId !== COMPUTE_BUDGET) throw new Error("Unexpected budget instruction");
    return toInstruction(raw, input.user);
  });
  const cleanup = built.cleanupInstruction as RawInstruction | null | undefined;
  const instructions = [
    ...list(built.setupInstructions),
    swap,
    ...(cleanup ? [cleanup] : []),
  ].map((raw) => toInstruction(raw, input.user));
  const tables = Array.isArray(built.addressLookupTableAddresses)
    ? (built.addressLookupTableAddresses as string[]).map((key) => new PublicKey(key))
    : [];
  return {
    computeBudget,
    instructions,
    lookupTables: tables,
    outAmount: String(quote.outAmount),
    minOut: String(quote.otherAmountThreshold),
  };
}
