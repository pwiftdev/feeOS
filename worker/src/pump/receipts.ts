import { createHash } from "node:crypto";
import {
  feeSharingConfigPda,
  normalizeQuoteMint,
  PUMP_AMM_PROGRAM_ID,
  PUMP_PROGRAM_ID,
  PUMP_SDK,
} from "@pump-fun/pump-sdk";
import type { PublicKey, VersionedTransactionResponse } from "@solana/web3.js";
import bs58 from "bs58";
import { TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import { readToken2022FeeCredit } from "./token-fee-receipt.ts";
import type { PumpProject } from "./project.ts";
import { verifyLpBurn } from "./lp-receipt.ts";

const EVENT_CPI = Buffer.from("e445a52e51cb9a1d", "hex");
const eventDiscriminator = (name: string) =>
  createHash("sha256").update(`event:${name}`).digest().subarray(0, 8);
const distributionEvent = eventDiscriminator("DistributeCreatorFeesEvent");
const depositEvent = eventDiscriminator("DepositEvent");
const buyEvent = eventDiscriminator("BuyEvent");

function eventBodies(
  receipt: VersionedTransactionResponse,
  program: PublicKey,
  header: Buffer,
) {
  const { meta, transaction } = receipt;
  if (!meta || meta.err) return [];
  const keys = transaction.message.getAccountKeys({
    accountKeysFromLookups: meta.loadedAddresses,
  });
  const cpiBodies = [];
  for (const group of meta.innerInstructions ?? []) {
    for (const ix of group.instructions) {
      if (!keys.get(ix.programIdIndex)?.equals(program)) continue;
      const data = Buffer.from(bs58.decode(ix.data));
      if (
        EVENT_CPI.equals(data.subarray(0, 8)) &&
        header.equals(data.subarray(8, 16))
      )
        cpiBodies.push(data.subarray(16));
    }
  }
  if (cpiBodies.length) return cpiBodies;

  const bodies = [];
  const stack: string[] = [];
  const programId = program.toBase58();
  for (const log of meta.logMessages ?? []) {
    const enter = /^Program (\w+) invoke \[\d+\]$/.exec(log);
    const leave = /^Program (\w+) (?:success|failed:.*)$/.exec(log);
    if (enter) stack.push(enter[1]);
    else if (leave) {
      if (stack.pop() !== leave[1]) return [];
    } else if (stack.at(-1) === programId && log.startsWith("Program data: ")) {
      const data = Buffer.from(log.slice(14), "base64");
      if (header.equals(data.subarray(0, 8))) bodies.push(data.subarray(8));
    }
  }
  return bodies;
}

function decodeDistribution(body: Buffer) {
  // Earlier SOL distributions omitted only the trailing quote mint. Match the
  // exact legacy length before filling that field with the SDK's SOL sentinel.
  const shareholderCountOffset = 8 + 4 * 32;
  const legacyLength =
    body.length >= shareholderCountOffset + 4
      ? shareholderCountOffset +
        4 +
        body.readUInt32LE(shareholderCountOffset) * 34 +
        8
      : 0;
  const data =
    body.length > 0 && body.length === legacyLength
      ? Buffer.concat([body, Buffer.alloc(32)])
      : body;
  return PUMP_SDK.decodeDistributeCreatorFeesEvent(data);
}

export function readPumpFeeReceipt(
  receipt: VersionedTransactionResponse,
  mint: PublicKey,
  wallet: PublicKey,
  quote: Pick<PumpProject["quote"], "mint" | "tokenProgram">,
) {
  const sharing = feeSharingConfigPda(mint);
  const gross = eventBodies(receipt, PUMP_PROGRAM_ID, distributionEvent).reduce(
    (total, body) => {
      const event = decodeDistribution(body);
      if (
        !event.mint.equals(mint) ||
        !event.sharingConfig.equals(sharing) ||
        !normalizeQuoteMint(event.quoteMint).equals(quote.mint) ||
        event.shareholders.length !== 1 ||
        !event.shareholders[0].address.equals(wallet) ||
        event.shareholders[0].shareBps !== 10_000
      )
        return total;
      return total + BigInt(event.distributed.toString());
    },
    0n,
  );
  return gross > 0n && quote.tokenProgram.equals(TOKEN_2022_PROGRAM_ID)
    ? readToken2022FeeCredit(receipt, quote.mint, wallet, sharing, gross)
    : gross;
}

export function verifyLiquidityDeposit(
  receipt: VersionedTransactionResponse,
  plan: {
    kind: "deposit" | "deposit-and-burn";
    pool: string;
    owner: string;
    maxBase: bigint;
    maxQuote: bigint;
    lpOut: bigint;
  },
) {
  const events = eventBodies(receipt, PUMP_AMM_PROGRAM_ID, depositEvent)
    .map((body) => PUMP_SDK.decodeDepositEventAmm(body))
    .filter(
      (event) =>
        event.pool.toBase58() === plan.pool &&
        event.user.toBase58() === plan.owner,
    );
  if (events.length !== 1)
    throw new Error("Expected one matching PumpSwap deposit receipt");
  const [event] = events;
  const quote =
    BigInt(event.quoteAmountIn.toString()) +
    BigInt(event.quoteTransferFee.toString());
  const base = BigInt(event.baseAmountIn.toString());
  const lp = BigInt(event.lpTokenAmountOut.toString());
  if (
    quote <= 0n ||
    base <= 0n ||
    lp <= 0n ||
    quote > plan.maxQuote ||
    base > plan.maxBase ||
    lp !== plan.lpOut
  )
    throw new Error("PumpSwap deposit does not match the journaled limits");
  if (plan.kind === "deposit-and-burn")
    verifyLpBurn(receipt, { ...plan, amount: lp });
  return { quote, base, lp };
}

/**
 * Proves a buyback leg: exactly one PumpSwap buy by the journaled owner into
 * the journaled project account, for the exact net amount, within the gross
 * quote cap — and, for purchase-and-burn, one signed BurnChecked of exactly
 * that amount from the same account in the same transaction.
 */
export function verifyPurchase(
  receipt: VersionedTransactionResponse,
  plan: {
    kind: "purchase" | "purchase-and-burn";
    pool: string;
    owner: string;
    projectMint: string;
    projectTokenProgram: string;
    projectAccount: string;
    projectDecimals: number;
    grossQuoteCapBaseUnits: string;
    netProjectBaseUnits: string;
  },
) {
  const net = BigInt(plan.netProjectBaseUnits);
  const cap = BigInt(plan.grossQuoteCapBaseUnits);
  if (!receipt.meta || receipt.meta.err || net <= 0n || cap <= 0n)
    throw new Error("Missing successful PumpSwap purchase receipt");
  const events = eventBodies(receipt, PUMP_AMM_PROGRAM_ID, buyEvent)
    .map((body) => PUMP_SDK.decodeBuyEventAmm(body))
    .filter(
      (event) =>
        event.pool.toBase58() === plan.pool &&
        event.user.toBase58() === plan.owner,
    );
  if (events.length !== 1)
    throw new Error("Expected one matching PumpSwap buy receipt");
  const [event] = events;
  const base = BigInt(event.baseAmountOut.toString());
  const quote = BigInt(event.userQuoteAmountIn.toString());
  if (
    event.userBaseTokenAccount.toBase58() !== plan.projectAccount ||
    base !== net ||
    quote <= 0n ||
    quote > cap
  )
    throw new Error("PumpSwap buy does not match the journaled amounts");
  let burned = 0n;
  if (plan.kind === "purchase-and-burn") {
    const message = receipt.transaction.message;
    const keys = message.getAccountKeys({
      accountKeysFromLookups: receipt.meta.loadedAddresses,
    });
    const burns = message.compiledInstructions.filter((ix) => {
      const [account, mint, owner] = ix.accountKeyIndexes;
      return (
        keys.get(ix.programIdIndex)?.toBase58() === plan.projectTokenProgram &&
        ix.accountKeyIndexes.length === 3 &&
        ix.data.length === 10 &&
        ix.data[0] === 15 && // BurnChecked
        keys.get(account)?.toBase58() === plan.projectAccount &&
        keys.get(mint)?.toBase58() === plan.projectMint &&
        keys.get(owner)?.toBase58() === plan.owner &&
        message.isAccountSigner(owner)
      );
    });
    if (
      burns.length !== 1 ||
      Buffer.from(burns[0].data).readBigUInt64LE(1) !== net ||
      burns[0].data[9] !== plan.projectDecimals
    )
      throw new Error(
        "Buyback burn does not match the journaled mint, owner and amount",
      );
    burned = net;
  }
  return { quote, base, burned };
}
