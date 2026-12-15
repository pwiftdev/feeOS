import { createHash } from "node:crypto";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  NATIVE_MINT,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { PublicKey } from "@solana/web3.js";
import { isEd25519WalletKey } from "../solana/signatures.ts";

const MAX_BASE_UNITS = (1n << 64n) - 1n;
export const BASIS_POINTS = 10_000;
export const MAX_RECIPIENTS = 5;
const SOL_MINT = NATIVE_MINT.toBase58();
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const SPL_TOKEN = TOKEN_PROGRAM_ID.toBase58();
const TOKEN_2022 = TOKEN_2022_PROGRAM_ID.toBase58();
const ZERO_ADDRESS = PublicKey.default.toBase58();
const RESERVED_ADDRESSES = new Set([
  ZERO_ADDRESS,
  SOL_MINT,
  SPL_TOKEN,
  TOKEN_2022,
  ASSOCIATED_TOKEN_PROGRAM_ID.toBase58(),
  "1nc1nerator11111111111111111111111111111111",
]);

export class WorkflowValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkflowValidationError";
  }
}

interface ProjectAsset {
  readonly projectMint: string;
  readonly quoteMint: string;
  readonly quoteTokenProgram: string;
  readonly quoteDecimals: number;
}

export interface WorkflowContext extends ProjectAsset {
  readonly projectWallet?: string;
  readonly recipients?: Readonly<Record<string, string>>;
}

export interface SplitRecipient {
  readonly address: string;
  readonly basisPoints: number;
}

export interface CompiledWorkflow extends ProjectAsset {
  readonly schemaVersion: 1;
  readonly recipients: readonly SplitRecipient[];
  readonly planHash: string;
}

export function canonicalAddress(value: unknown): PublicKey | null {
  if (typeof value !== "string" || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value))
    return null;
  try {
    const key = new PublicKey(value);
    return key.toBase58() === value ? key : null;
  } catch {
    return null;
  }
}

function checkDecimals(decimals: number) {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255)
    throw new WorkflowValidationError("The quote asset has invalid decimals");
}

export function checkedAsset(context: ProjectAsset): ProjectAsset {
  const { projectMint, quoteMint, quoteTokenProgram, quoteDecimals } = context;
  checkDecimals(quoteDecimals);
  if (
    !canonicalAddress(projectMint) ||
    !canonicalAddress(quoteMint) ||
    projectMint === ZERO_ADDRESS ||
    quoteMint === ZERO_ADDRESS ||
    projectMint === quoteMint ||
    (quoteTokenProgram !== SPL_TOKEN && quoteTokenProgram !== TOKEN_2022) ||
    (quoteMint === SOL_MINT &&
      (quoteDecimals !== 9 || quoteTokenProgram !== SPL_TOKEN)) ||
    (quoteMint === USDC_MINT &&
      (quoteDecimals !== 6 || quoteTokenProgram !== SPL_TOKEN))
  ) {
    throw new WorkflowValidationError(
      "The project and quote asset are invalid",
    );
  }
  return { projectMint, quoteMint, quoteTokenProgram, quoteDecimals };
}

export function matchesQuote(token: unknown, quoteMint: string) {
  return (
    token === undefined ||
    token === quoteMint ||
    (token === "SOL" && quoteMint === SOL_MINT) ||
    (token === "USDC" && quoteMint === USDC_MINT)
  );
}

function walletAddress(value: unknown): string {
  const key = canonicalAddress(value);
  const address = key?.toBase58();
  if (
    !key ||
    !address ||
    RESERVED_ADDRESSES.has(address) ||
    !isEd25519WalletKey(key)
  ) {
    throw new WorkflowValidationError(
      "A recipient must be an on-curve wallet address",
    );
  }
  return address;
}

function compareAddresses(a: SplitRecipient, b: SplitRecipient) {
  if (a.address === b.address) return 0;
  return a.address < b.address ? -1 : 1;
}

export function isBasisPoints(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value > 0 &&
    value <= BASIS_POINTS
  );
}

export function checkedRecipients(
  raw: readonly SplitRecipient[],
  asset: ProjectAsset,
  projectWallet?: string,
) {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_RECIPIENTS)
    throw new WorkflowValidationError("A split needs one to five wallets");
  const seen = new Set([asset.projectMint, asset.quoteMint]);
  if (projectWallet !== undefined) seen.add(walletAddress(projectWallet));
  let sum = 0;
  const recipients = Array.from(raw, (entry) => {
    if (!entry || typeof entry !== "object")
      throw new WorkflowValidationError(
        "The workflow plan has an invalid recipient",
      );
    const { address: value, basisPoints } = entry;
    const address = walletAddress(value);
    if (seen.has(address)) {
      throw new WorkflowValidationError(
        "A split cannot repeat a wallet or pay a project, quote mint or vault address",
      );
    }
    if (!isBasisPoints(basisPoints))
      throw new WorkflowValidationError(
        "Split shares must be positive whole basis points",
      );
    seen.add(address);
    sum += basisPoints;
    return { address, basisPoints };
  });
  if (sum !== BASIS_POINTS)
    throw new WorkflowValidationError(
      "Split shares must total 100% (10,000 basis points)",
    );
  return recipients.sort(compareAddresses);
}

export function makeCompiledPlan(
  asset: ProjectAsset,
  recipients: readonly SplitRecipient[],
): CompiledWorkflow {
  const plan = { schemaVersion: 1 as const, ...asset, recipients };
  const planHash = createHash("sha256")
    .update(JSON.stringify(plan))
    .digest("hex");
  return { ...plan, planHash };
}

function checkedBaseUnits(value: unknown) {
  if (
    typeof value !== "bigint" &&
    (typeof value !== "string" || !/^(?:0|[1-9][0-9]{0,19})$/.test(value))
  )
    throw new WorkflowValidationError(
      "An amount must be a whole base-unit integer",
    );
  const amount = BigInt(value);
  if (amount < 0n || amount > MAX_BASE_UNITS)
    throw new WorkflowValidationError(
      "The amount is outside the Solana u64 range",
    );
  return amount;
}

export function parseQuoteAmount(value: unknown, decimals: number): bigint {
  checkDecimals(decimals);
  if (typeof value !== "string" || value.length > 21 + decimals)
    throw new WorkflowValidationError(
      "A quote amount must be a decimal string",
    );
  const match = /^(0|[1-9][0-9]{0,19})(?:\.([0-9]+))?$/.exec(value);
  if (!match || (match[2]?.length ?? 0) > decimals)
    throw new WorkflowValidationError(
      "The quote amount exceeds the asset precision or has an invalid format",
    );
  const units =
    BigInt(match[1]) * 10n ** BigInt(decimals) +
    BigInt(match[2]?.padEnd(decimals, "0") || "0");
  return checkedBaseUnits(units);
}

export function allocateWorkflow(
  plan: CompiledWorkflow,
  totalBaseUnits: string | bigint,
) {
  if (!plan || plan.schemaVersion !== 1)
    throw new WorkflowValidationError(
      "The workflow plan version is unsupported",
    );
  const asset = checkedAsset(plan);
  const recipients = checkedRecipients(plan.recipients, asset);
  if (makeCompiledPlan(asset, recipients).planHash !== plan.planHash)
    throw new WorkflowValidationError(
      "The workflow plan hash does not match its saved split",
    );
  const total = checkedBaseUnits(totalBaseUnits);
  const divisor = BigInt(BASIS_POINTS);
  let remaining = total;
  const payouts = recipients.map((recipient) => {
    const product = total * BigInt(recipient.basisPoints);
    const amount = product / divisor;
    remaining -= amount;
    return { ...recipient, amount, remainder: product % divisor };
  });
  const ordered = [...payouts].sort((a, b) => {
    if (a.remainder === b.remainder) return compareAddresses(a, b);
    return a.remainder > b.remainder ? -1 : 1;
  });
  // Largest remainders receive one unit each; wallet address breaks ties consistently.
  for (let i = 0; i < Number(remaining); i++) ordered[i].amount++;
  return payouts.map(({ address, basisPoints, amount }) => ({
    address,
    basisPoints,
    amountBaseUnits: amount.toString(),
  }));
}
