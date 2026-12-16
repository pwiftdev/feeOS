import {
  ACCOUNT_SIZE,
  ExtensionType,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAccountLen,
  getAssociatedTokenAddressSync,
  getExtensionTypes,
  unpackAccount,
  unpackMint,
} from "@solana/spl-token";
import {
  ComputeBudgetProgram,
  PACKET_DATA_SIZE,
  PublicKey,
  TransactionMessage,
  VersionedTransaction,
  type Connection,
} from "@solana/web3.js";
import { ApiError, needAddress, parseAddress } from "../api/http.ts";
import { isEd25519WalletKey } from "../solana/signatures.ts";

const U64_MAX = (1n << 64n) - 1n;
const ACCOUNT_QUERY_SIZE = 100;
const QUOTE_CONCURRENCY = 8;
const SIGNATURE_FEE = 5_000;
// Batches the wallet signs in a single prompt.
export const BATCHES_PER_PROMPT = 10;
// Priority fee per compute unit: the recent median, kept within a modest range.
export const PRIORITY_MIN_MICRO_LAMPORTS = 10_000;
export const PRIORITY_MAX_MICRO_LAMPORTS = 200_000;
const PRIORITY_DEFAULT_MICRO_LAMPORTS = 50_000;
// Compute-unit budget per instruction, with headroom over measured usage.
const COMPUTE_UNITS = {
  base: 5_000,
  classic: { create: 32_000, transfer: 8_000 },
  token2022: { create: 48_000, transfer: 14_000 },
};
const MAX_COMPUTE_UNITS = 1_400_000;

export interface AirdropInput {
  mint: string;
  amount: string;
  recipients: string[];
}

export interface BatchQuote {
  recipients: string[];
  /** Signature fee plus priority fee, in lamports. */
  transactionFee: number;
  priorityFee: number;
  computeUnits: number;
  accountRent: number;
  newAccounts: number;
}

export interface AirdropQuote extends Omit<AirdropInput, "recipients"> {
  tokenProgram: string;
  decimals: number;
  amountBaseUnits: string;
  totalBaseUnits: string;
  transactionFee: number;
  priorityFee: number;
  priorityMicroLamports: number;
  accountRent: number;
  /** Lamports the wallet must keep to stay rent-exempt after paying. */
  reserveLamports: number;
  availableLamports: number;
  batches: BatchQuote[];
}

export function parseAirdropInput(
  input: Record<string, unknown>,
  wallet: string,
): AirdropInput {
  const mint = needAddress(input.mint).toBase58();
  const { amount, recipients } = input;
  if (
    typeof amount !== "string" ||
    amount.length > 80 ||
    !/^\d+(?:\.\d+)?$/.test(amount)
  )
    throw new ApiError(400, "invalid_airdrop_amount");
  if (
    !Array.isArray(recipients) ||
    recipients.length < 1 ||
    recipients.length > 500
  )
    throw new ApiError(400, "invalid_airdrop_count");

  const addresses = new Set<string>();
  recipients.forEach((recipient: unknown, index) => {
    // Error codes carry the recipient's position so the page can point at it.
    const key = parseAddress(recipient);
    if (!key || !isEd25519WalletKey(key) || recipient === wallet)
      throw new ApiError(400, `invalid_airdrop_recipient:${index}`);
    if (addresses.has(key.toBase58()))
      throw new ApiError(400, `duplicate_recipient:${index}`);
    addresses.add(key.toBase58());
  });
  return { mint, amount, recipients: [...addresses] };
}

export function parseTokenAmount(
  amount: string,
  decimals: number,
  recipientCount: number,
) {
  const [whole, fraction = ""] = amount.split(".");
  if (fraction.length > decimals)
    throw new ApiError(400, "invalid_airdrop_amount");
  const units = BigInt(whole + fraction.padEnd(decimals, "0"));
  if (units <= 0n || units * BigInt(recipientCount) > U64_MAX)
    throw new ApiError(400, "invalid_airdrop_amount");
  return units;
}

function readMint(
  mint: PublicKey,
  info: Awaited<ReturnType<Connection["getAccountInfo"]>>,
) {
  if (
    !info ||
    (!info.owner.equals(TOKEN_PROGRAM_ID) &&
      !info.owner.equals(TOKEN_2022_PROGRAM_ID))
  )
    throw new ApiError(400, "invalid_airdrop_mint");
  try {
    const decoded = unpackMint(mint, info, info.owner);
    if (
      !decoded.isInitialized ||
      getExtensionTypes(decoded.tlvData).some(
        (type) =>
          type !== ExtensionType.MetadataPointer &&
          type !== ExtensionType.TokenMetadata,
      )
    )
      throw new Error();
    return { program: info.owner, decimals: decoded.decimals };
  } catch {
    throw new ApiError(400, "unsupported_airdrop_mint");
  }
}

function tokenAccountSize(program: PublicKey) {
  return program.equals(TOKEN_2022_PROGRAM_ID)
    ? getAccountLen([ExtensionType.ImmutableOwner])
    : ACCOUNT_SIZE;
}

type Coin = Pick<
  AirdropQuote,
  "mint" | "tokenProgram" | "decimals" | "amountBaseUnits"
>;

export function batchComputeUnits(
  tokenProgram: string,
  transfers: number,
  creates: number,
) {
  const cost = new PublicKey(tokenProgram).equals(TOKEN_2022_PROGRAM_ID)
    ? COMPUTE_UNITS.token2022
    : COMPUTE_UNITS.classic;
  return Math.min(
    MAX_COMPUTE_UNITS,
    COMPUTE_UNITS.base + transfers * cost.transfer + creates * cost.create,
  );
}

export function priorityFee(computeUnits: number, microLamports: number) {
  return Math.ceil((computeUnits * microLamports) / 1_000_000);
}

/** Median recent priority fee for the sender's token account, clamped to a modest range. */
export async function priorityPrice(
  connection: Connection,
  writable: PublicKey[],
) {
  try {
    const fees = (
      await connection.getRecentPrioritizationFees({
        lockedWritableAccounts: writable,
      })
    )
      .map((entry) => entry.prioritizationFee)
      .filter((fee) => Number.isFinite(fee) && fee >= 0)
      .sort((a, b) => a - b);
    if (!fees.length) return PRIORITY_MIN_MICRO_LAMPORTS;
    const middle = fees.length >> 1;
    const median =
      fees.length % 2 ? fees[middle] : (fees[middle - 1] + fees[middle]) / 2;
    return Math.round(
      Math.min(
        PRIORITY_MAX_MICRO_LAMPORTS,
        Math.max(PRIORITY_MIN_MICRO_LAMPORTS, median),
      ),
    );
  } catch {
    return PRIORITY_DEFAULT_MICRO_LAMPORTS;
  }
}

function buildBatch(
  wallet: PublicKey,
  quote: Coin,
  recipients: string[],
  blockhash: string,
  microLamports: number,
  createAccounts?: Set<string>,
) {
  const mint = new PublicKey(quote.mint);
  const program = new PublicKey(quote.tokenProgram);
  const source = getAssociatedTokenAddressSync(mint, wallet, false, program);
  let creates = 0;
  const transfers = recipients.flatMap((address) => {
    const recipient = new PublicKey(address);
    const destination = getAssociatedTokenAddressSync(
      mint,
      recipient,
      false,
      program,
    );
    const create = !createAccounts || createAccounts.has(address);
    if (create) creates += 1;
    return [
      ...(create
        ? [
            createAssociatedTokenAccountIdempotentInstruction(
              wallet,
              destination,
              recipient,
              mint,
              program,
            ),
          ]
        : []),
      createTransferCheckedInstruction(
        source,
        mint,
        destination,
        wallet,
        BigInt(quote.amountBaseUnits),
        quote.decimals,
        [],
        program,
      ),
    ];
  });
  const computeUnits = batchComputeUnits(
    quote.tokenProgram,
    recipients.length,
    creates,
  );
  const transaction = new VersionedTransaction(
    new TransactionMessage({
      payerKey: wallet,
      recentBlockhash: blockhash,
      instructions: [
        ComputeBudgetProgram.setComputeUnitLimit({ units: computeUnits }),
        ComputeBudgetProgram.setComputeUnitPrice({ microLamports }),
        ...transfers,
      ],
    }).compileToV0Message(),
  );
  return { transaction, computeUnits };
}

export function splitBatches<T>(values: T[], size: number) {
  const batches: T[][] = [];
  for (let i = 0; i < values.length; i += size)
    batches.push(values.slice(i, i + size));
  return batches;
}

/** Packs recipients greedily, measuring the worst case (every account created) against the packet limit. */
function partition(
  wallet: PublicKey,
  quote: Coin,
  recipients: string[],
  blockhash: string,
  microLamports: number,
) {
  const batches: string[][] = [];
  let batch: string[] = [];
  for (const recipient of recipients) {
    const candidate = [...batch, recipient];
    let size = Infinity;
    try {
      size = buildBatch(wallet, quote, candidate, blockhash, microLamports)
        .transaction.serialize().length;
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
    }
    if (size > PACKET_DATA_SIZE) {
      if (batch.length === 0) throw new ApiError(400, "transaction_too_large");
      batches.push(batch);
      batch = [recipient];
    } else {
      batch = candidate;
    }
  }
  if (batch.length) batches.push(batch);
  return batches;
}

async function batchFee(
  connection: Connection,
  transaction: VersionedTransaction,
  computeUnits: number,
  microLamports: number,
) {
  const { value } = await connection.getFeeForMessage(
    transaction.message,
    "confirmed",
  );
  if (value === null) throw new ApiError(503, "rpc_unavailable");
  const priority = priorityFee(computeUnits, microLamports);
  // Some RPCs report only the signature fee, so never quote less than both parts.
  return {
    transactionFee: Math.max(value, SIGNATURE_FEE + priority),
    priorityFee: priority,
  };
}

export async function estimateAirdrop(
  connection: Connection,
  payer: string,
  input: AirdropInput,
): Promise<AirdropQuote> {
  const wallet = new PublicKey(payer);
  const mint = new PublicKey(input.mint);
  const { program, decimals } = readMint(
    mint,
    await connection.getAccountInfo(mint, "confirmed"),
  );
  const units = parseTokenAmount(
    input.amount,
    decimals,
    input.recipients.length,
  );
  const total = units * BigInt(input.recipients.length);
  const coin = {
    mint: input.mint,
    tokenProgram: program.toBase58(),
    decimals,
    amountBaseUnits: units.toString(),
  };
  const addresses = input.recipients.map((address) =>
    getAssociatedTokenAddressSync(mint, new PublicKey(address), false, program),
  );
  const source = getAssociatedTokenAddressSync(mint, wallet, false, program);
  const [sourceInfo, solBalance, rent, reserve, block, price, ...accountGroups] =
    await Promise.all([
      connection.getAccountInfo(source, "confirmed"),
      connection.getBalance(wallet, "confirmed"),
      connection.getMinimumBalanceForRentExemption(
        tokenAccountSize(program),
        "confirmed",
      ),
      connection.getMinimumBalanceForRentExemption(0, "confirmed"),
      connection.getLatestBlockhash("confirmed"),
      priorityPrice(connection, [source]),
      ...splitBatches(addresses, ACCOUNT_QUERY_SIZE).map((group) =>
        connection.getMultipleAccountsInfo(group, "confirmed"),
      ),
    ]);
  if (!sourceInfo) throw new ApiError(400, "insufficient_airdrop_tokens");
  const sourceAccount = unpackAccount(source, sourceInfo, program);
  if (
    !sourceAccount.owner.equals(wallet) ||
    sourceAccount.isFrozen ||
    sourceAccount.amount < total
  )
    throw new ApiError(400, "insufficient_airdrop_tokens");
  const missing = new Set<string>();
  accountGroups.flat().forEach((info, index) => {
    const owner = input.recipients[index];
    if (!info) {
      missing.add(owner);
      return;
    }
    try {
      const account = unpackAccount(addresses[index], info, program);
      if (
        !account.isInitialized ||
        account.isFrozen ||
        !account.mint.equals(mint) ||
        account.owner.toBase58() !== owner
      )
        throw new Error();
    } catch {
      throw new ApiError(400, `invalid_airdrop_token_account:${index}`);
    }
  });

  const batches: BatchQuote[] = [];
  for (const group of splitBatches(
    partition(wallet, coin, input.recipients, block.blockhash, price),
    QUOTE_CONCURRENCY,
  )) {
    batches.push(
      ...(await Promise.all(
        group.map(async (recipients) => {
          const created = new Set(
            recipients.filter((address) => missing.has(address)),
          );
          const { transaction, computeUnits } = buildBatch(
            wallet,
            coin,
            recipients,
            block.blockhash,
            price,
            created,
          );
          const fee = await batchFee(
            connection,
            transaction,
            computeUnits,
            price,
          );
          return {
            recipients,
            ...fee,
            computeUnits,
            newAccounts: created.size,
            accountRent: created.size * rent,
          };
        }),
      )),
    );
  }
  const sum = (key: "transactionFee" | "priorityFee" | "accountRent") =>
    batches.reduce((total, batch) => total + batch[key], 0);
  return {
    ...coin,
    amount: input.amount,
    totalBaseUnits: total.toString(),
    transactionFee: sum("transactionFee"),
    priorityFee: sum("priorityFee"),
    priorityMicroLamports: price,
    accountRent: sum("accountRent"),
    reserveLamports: reserve,
    availableLamports: solBalance,
    batches,
  };
}

export interface PreparedBatch {
  index: number;
  message: string;
  transaction: string;
  blockhash: string;
  lastValidBlockHeight: number;
}

/**
 * Builds unsigned transactions for several batches against one fresh blockhash,
 * so the wallet can sign them all in a single prompt.
 */
export async function prepareAirdropBatches(
  connection: Connection,
  payer: string,
  quote: AirdropQuote,
  indexes: number[],
): Promise<PreparedBatch[]> {
  const wallet = new PublicKey(payer);
  const mint = new PublicKey(quote.mint);
  const program = new PublicKey(quote.tokenProgram);
  const owners = indexes.flatMap((index) => quote.batches[index].recipients);
  const addresses = owners.map((address) =>
    getAssociatedTokenAddressSync(mint, new PublicKey(address), false, program),
  );
  const [block, rent, ...groups] = await Promise.all([
    connection.getLatestBlockhash("confirmed"),
    connection.getMinimumBalanceForRentExemption(
      tokenAccountSize(program),
      "confirmed",
    ),
    ...splitBatches(addresses, ACCOUNT_QUERY_SIZE).map((group) =>
      connection.getMultipleAccountsInfo(group, "confirmed"),
    ),
  ]);
  const accounts = groups.flat();
  const missing = new Set(owners.filter((_, index) => !accounts[index]));
  // The priority price is fixed at quote time so the signed cost cannot drift upward.
  const price = quote.priorityMicroLamports;
  return Promise.all(
    indexes.map(async (index) => {
      const batch = quote.batches[index];
      const created = new Set(
        batch.recipients.filter((address) => missing.has(address)),
      );
      const { transaction, computeUnits } = buildBatch(
        wallet,
        quote,
        batch.recipients,
        block.blockhash,
        price,
        created,
      );
      const { transactionFee } = await batchFee(
        connection,
        transaction,
        computeUnits,
        price,
      );
      if (
        transactionFee + created.size * rent >
        batch.transactionFee + batch.accountRent
      )
        throw new ApiError(409, "airdrop_cost_changed");
      return {
        index,
        message: Buffer.from(transaction.message.serialize()).toString(
          "base64",
        ),
        transaction: Buffer.from(transaction.serialize()).toString("base64"),
        blockhash: block.blockhash,
        lastValidBlockHeight: block.lastValidBlockHeight,
      };
    }),
  );
}
