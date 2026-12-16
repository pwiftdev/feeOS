import { OnlinePumpSdk } from "@pump-fun/pump-sdk";
import { NATIVE_MINT, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import {
  ComputeBudgetProgram,
  type Connection,
  type Keypair,
  type TransactionInstruction,
  type VersionedTransactionResponse,
  PublicKey,
  SystemProgram,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import { verifyPayoutOutcome, verifySignedPayout } from "../payouts/receipt.ts";
import { planPumpFeeClaim } from "../pump/fees.ts";
import { readPumpFeeReceipt } from "../pump/receipts.ts";
import { TOTAL_BPS, type Leg } from "../router/legs.ts";
import { actionLegFor, buildActionLeg, deferLeg, LEG_RENT_BUFFER_LAMPORTS, legKey, LegUnavailable } from "./legs.ts";
import { makeSolanaTransactionChain } from "../solana/chain.ts";
import type { SignedAttempt } from "../solana/recovery.ts";
import { verifyEd25519Signature } from "../solana/signatures.ts";
import { prepareUnsignedTransaction } from "../solana/unsigned-transaction.ts";

export type LegCarry = Record<string, string>;

export interface PayoutPlan {
  // Credit consumed by this payout (transfers + newly carried amounts + gas top-up).
  allocatedLamports: string;
  // Part of the allocation kept in the wallet to restore the gas reserve.
  topupLamports: string;
  transfers: { address: string; lamports: string }[];
  priorCarry: LegCarry;
  nextCarry: LegCarry;
  feeLamports: string;
}

export interface AutomationJob {
  mint: string;
  owner: string;
  projectWallet: string;
  legs: readonly Leg[];
  // Minimum context slot for reads and receipts: the activation slot, or the cancel slot for refunds.
  verifiedSlot: number;
  minimumClaimLamports: string;
  maximumPayoutLamports: string;
  feeReserveLamports: string;
  creditLamports: string;
  legCarry?: LegCarry;
  phase: "claim" | "payout" | "leg" | "refund";
  payout?: PayoutPlan;
  // For the leg phase: the action leg's carry key and the lamports this transaction spends.
  leg?: { key: string; lamports: string };
}

export interface AutomationOperation {
  mint: string;
  projectWallet: string;
  phase: AutomationJob["phase"];
  minimumContextSlot: number;
  unsignedTransactionBase64: string;
  // Lamports leaving the wallet through transfers.
  payoutLamports: string;
  allocatedLamports?: string;
  priorCarry?: LegCarry;
  nextCarry?: LegCarry;
  legKey?: string;
}

export const LAMPORTS_PER_SIGNATURE = 5_000n;
export const CLAIM_COMPUTE_UNITS = 550_000;
export const PAYOUT_COMPUTE_UNITS = 30_000;
export const DEFAULT_PRIORITY_MICROLAMPORTS = 20_000;
export const MAX_PRIORITY_MICROLAMPORTS = 1_000_000;

// Total fee for a one-signature transaction with a compute unit limit and price.
export function automationNetworkFee(units: number, microLamports: number) {
  return LAMPORTS_PER_SIGNATURE +
    (BigInt(units) * BigInt(microLamports) + 999_999n) / 1_000_000n;
}

export function priorityMicroLamports(value: string | undefined) {
  if (value === undefined || value === "") return DEFAULT_PRIORITY_MICROLAMPORTS;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > MAX_PRIORITY_MICROLAMPORTS)
    throw new Error("Invalid automation priority fee");
  return parsed;
}

export type AutomationEffect = { lamports: string };

type AutomationReceipt = {
  failed: boolean;
  transaction: VersionedTransactionResponse;
};

const safeUnsigned = (value: string) => {
  if (
    !/^(?:0|[1-9][0-9]{0,15})$/.test(value) ||
    !Number.isSafeInteger(Number(value))
  )
    throw new Error("Automation amount exceeds safe SOL accounting limits");
  return BigInt(value);
};

function rpcLamports(value: number) {
  if (!Number.isSafeInteger(value) || value < 0)
    throw new Error("RPC returned an invalid lamport amount");
  return BigInt(value);
}

const sol = {
  mint: NATIVE_MINT.toBase58(),
  tokenProgram: TOKEN_PROGRAM_ID.toBase58(),
  decimals: 9,
};

export function verifyAutomationOutcome(
  receipt: AutomationReceipt,
  { signature, operation }: SignedAttempt<AutomationOperation>,
) {
  const { failed } = verifyPayoutOutcome(receipt.transaction, {
    signature,
    unsignedTransactionBase64: operation.unsignedTransactionBase64,
    minContextSlot: operation.minimumContextSlot,
  });
  if (failed !== receipt.failed)
    throw new Error("Conflicting automation receipt status");
}

export function verifyAutomationEffect(
  { transaction }: AutomationReceipt,
  operation: AutomationOperation,
): AutomationEffect {
  if (operation.phase === "payout")
    return { lamports: operation.allocatedLamports ?? operation.payoutLamports };
  if (operation.phase === "refund" || operation.phase === "leg")
    return { lamports: operation.payoutLamports };

  const credit = readAutomationClaimCredit(transaction, operation);
  if (credit === 0n)
    throw new Error("No matching spendable SOL in the Pump fee receipt");
  return { lamports: credit.toString() };
}

function readAutomationClaimCredit(
  transaction: VersionedTransactionResponse,
  context: Pick<AutomationOperation, "mint" | "projectWallet">,
) {
  const meta = transaction.meta;
  if (!meta || meta.err !== null) return 0n;
  const wallet = new PublicKey(context.projectWallet);
  const message = transaction.transaction.message;
  const index = message
    .getAccountKeys({ accountKeysFromLookups: meta.loadedAddresses })
    .keySegments()
    .flat()
    .findIndex((key) => key.equals(wallet));
  if (index < 0 || !message.isAccountWritable(index)) return 0n;
  const gross = readPumpFeeReceipt(
    transaction,
    new PublicKey(context.mint),
    wallet,
    {
      mint: NATIVE_MINT,
      tokenProgram: TOKEN_PROGRAM_ID,
    },
  );
  if (gross <= 0n) return 0n;
  const net =
    rpcLamports(meta.postBalances[index]) -
    rpcLamports(meta.preBalances[index]) +
    (index === 0 ? rpcLamports(meta.fee) : 0n);
  // A claim can fund accounts. Credit only what the verified share actually added.
  if (net <= 0n) return 0n;
  return net < gross ? net : gross;
}

export function verifyAutomationExternalCredit(
  receipt: VersionedTransactionResponse,
  signature: string,
  context: Pick<
    AutomationOperation,
    "mint" | "projectWallet" | "minimumContextSlot"
  >,
) {
  if (
    !Number.isSafeInteger(receipt.slot) ||
    receipt.slot < context.minimumContextSlot
  )
    return 0n;
  const credit = readAutomationClaimCredit(receipt, context);
  if (credit === 0n) return 0n;
  const { signatures, message } = receipt.transaction;
  if (
    signatures[0] !== signature ||
    !message.staticAccountKeys[0] ||
    !verifyEd25519Signature(
      message.staticAccountKeys[0],
      signature,
      message.serialize(),
    )
  )
    throw new Error("External Pump receipt signature does not match");
  return credit;
}

interface Share {
  key: string;
  // Wallet shares are paid by the payout transaction; action shares fill a bucket that a leg
  // transaction spends later.
  wallet: boolean;
  bps: number;
}

// Every leg of the locked flow, plus the unassigned remainder, which belongs to the creator
// (a manual run keeps it in the creator wallet).
export function payoutShares(job: Pick<AutomationJob, "legs" | "owner" | "projectWallet" | "mint">): Share[] {
  const shares: Share[] = [];
  const seen = new Set<string>();
  let assigned = 0;
  for (const leg of job.legs) {
    const key = legKey(leg);
    if (seen.has(key)) throw new Error("Automation legs repeat a destination");
    seen.add(key);
    if (leg.type === "wallet" && [job.projectWallet, job.mint, job.owner].includes(leg.address))
      throw new Error("Automation pays an invalid wallet");
    if (!Number.isInteger(leg.bps) || leg.bps < 1) throw new Error("Automation leg has an invalid share");
    assigned += leg.bps;
    shares.push({ key, wallet: leg.type === "wallet", bps: leg.bps });
  }
  if (!shares.length || assigned > TOTAL_BPS) throw new Error("Automation legs exceed the full split");
  if (assigned < TOTAL_BPS) shares.push({ key: job.owner, wallet: true, bps: TOTAL_BPS - assigned });
  return shares;
}

// Deterministic integer split of `amount`. Rounding dust goes to the largest share.
export function splitShares(shares: readonly Share[], amount: bigint) {
  const out = new Map<string, bigint>();
  let given = 0n;
  let largest = shares[0];
  for (const share of shares) {
    const value = (amount * BigInt(share.bps)) / BigInt(TOTAL_BPS);
    out.set(share.key, value);
    given += value;
    if (share.bps > largest.bps) largest = share;
  }
  out.set(largest.key, out.get(largest.key)! + amount - given);
  return out;
}

function carryTotal(carry: LegCarry | undefined) {
  return Object.values(carry ?? {}).reduce((sum, value) => sum + safeUnsigned(value), 0n);
}

// Pure payout planning. Never stalls: wallets that cannot receive a sub-rent amount yet carry it
// forward, action legs always carry into their bucket, and if network fees have drained the gas
// reserve the allocation tops it up first.
export function planAutomationPayout(input: {
  job: Pick<AutomationJob, "mint" | "owner" | "legs" | "projectWallet" | "creditLamports" | "legCarry" | "maximumPayoutLamports" | "feeReserveLamports">;
  balance: bigint;
  rent: bigint;
  fee: bigint;
  existing: ReadonlySet<string>;
}): PayoutPlan {
  const { job, balance, rent, fee, existing } = input;
  const shares = payoutShares(job);
  const credit = safeUnsigned(job.creditLamports);
  const maximum = safeUnsigned(job.maximumPayoutLamports);
  const reserve = safeUnsigned(job.feeReserveLamports);
  const minimumBalance = rent > reserve ? rent : reserve;
  const priorCarry: LegCarry = {};
  for (const [key, value] of Object.entries(job.legCarry ?? {}))
    if (safeUnsigned(value) > 0n) priorCarry[key] = value;
  const carried = carryTotal(priorCarry);
  for (const key of Object.keys(priorCarry))
    if (!shares.some((share) => share.key === key))
      throw new Error("Carried payout belongs to an unknown leg");
  const allocated = credit < maximum ? credit : maximum;
  const gasBefore = balance - credit - carried;

  const attempt = (topup: bigint) => {
    const amounts = allocated - topup > 0n ? splitShares(shares, allocated - topup) : new Map<string, bigint>();
    const transfers: PayoutPlan["transfers"] = [];
    const nextCarry: LegCarry = {};
    for (const { key, wallet } of shares) {
      const due = (amounts.get(key) ?? 0n) + safeUnsigned(priorCarry[key] ?? "0");
      if (due === 0n) continue;
      if (wallet && (existing.has(key) || due >= rent)) transfers.push({ address: key, lamports: due.toString() });
      else nextCarry[key] = due.toString();
    }
    return { transfers, nextCarry };
  };

  const clamp = (value: bigint) => (value < 0n ? 0n : value > allocated ? allocated : value);
  let topup = clamp(minimumBalance + fee - gasBefore);
  let { transfers, nextCarry } = attempt(topup);
  if (!transfers.length) {
    // Without a transaction there is no network fee to reserve for.
    const lower = clamp(minimumBalance - gasBefore);
    const retry = attempt(lower);
    if (!retry.transfers.length) {
      topup = lower;
      nextCarry = retry.nextCarry;
    }
  }
  const networkFee = transfers.length ? fee : 0n;
  if (transfers.length && gasBefore + topup - networkFee < minimumBalance) {
    // Even the full allocation cannot restore the reserve. Keep all of it as gas, pay nothing and
    // keep prior carries owed. The deployment reports low gas until it is topped up or fees accrue.
    return {
      allocatedLamports: allocated.toString(),
      topupLamports: allocated.toString(),
      transfers: [],
      priorCarry,
      nextCarry: { ...priorCarry },
      feeLamports: "0",
    };
  }
  return {
    allocatedLamports: allocated.toString(),
    topupLamports: topup.toString(),
    transfers,
    priorCarry,
    nextCarry,
    feeLamports: networkFee.toString(),
  };
}

async function walletState(primary: Connection, job: AutomationJob) {
  const wallet = new PublicKey(job.projectWallet);
  const [walletBalance, rentExemption] = await Promise.all([
    primary.getBalance(wallet, {
      commitment: "finalized",
      minContextSlot: job.verifiedSlot,
    }),
    primary.getMinimumBalanceForRentExemption(0, "finalized"),
  ]);
  return { wallet, balance: rpcLamports(walletBalance), rent: rpcLamports(rentExemption) };
}

// Reads the chain and plans a payout. A plan without transfers is applied by the caller as a
// database-only carry forward.
export async function inspectAutomationPayout(
  primary: Connection,
  job: AutomationJob,
  microLamports = DEFAULT_PRIORITY_MICROLAMPORTS,
) {
  const { balance, rent } = await walletState(primary, job);
  const legs = payoutShares(job).filter((share) => share.wallet).map(({ key }) => new PublicKey(key));
  const accounts = await primary.getMultipleAccountsInfo(legs, {
    commitment: "finalized",
    minContextSlot: job.verifiedSlot,
  });
  const existing = new Set(legs.flatMap((key, index) => (accounts[index] ? [key.toBase58()] : [])));
  return planAutomationPayout({
    job, balance, rent, existing,
    fee: automationNetworkFee(PAYOUT_COMPUTE_UNITS, microLamports),
  });
}

// Gas available for network fees: the balance minus everything owed to the legs.
export async function automationGas(primary: Connection, job: AutomationJob) {
  const { balance } = await walletState(primary, job);
  return balance - safeUnsigned(job.creditLamports) - carryTotal(job.legCarry);
}

function priced(units: number, microLamports: number) {
  return [
    ComputeBudgetProgram.setComputeUnitLimit({ units }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports }),
  ];
}

// Rebuilds a planned claim with a compute unit price. The plan is v0 without lookup tables.
function claimInstructions(unsignedTransactionBase64: string, microLamports: number) {
  const planned = VersionedTransaction.deserialize(Buffer.from(unsignedTransactionBase64, "base64"));
  if (planned.message.addressTableLookups.length)
    throw new Error("Automation claims must not use address lookup tables");
  const instructions: TransactionInstruction[] = TransactionMessage.decompile(planned.message).instructions
    .filter((instruction) => !instruction.programId.equals(ComputeBudgetProgram.programId));
  return [...priced(CLAIM_COMPUTE_UNITS, microLamports), ...instructions];
}

export function createAutomationChain(
  primary: Connection,
  archival: Connection,
  loadKey: (job: AutomationJob) => Promise<Keypair>,
  options: { priorityMicroLamports?: number } = {},
) {
  const microLamports = options.priorityMicroLamports ?? DEFAULT_PRIORITY_MICROLAMPORTS;
  return makeSolanaTransactionChain<AutomationJob, AutomationOperation>(
    primary,
    archival,
    async (job) => {
      const mint = new PublicKey(job.mint);
      const wallet = new PublicKey(job.projectWallet);
      const owner = new PublicKey(job.owner);
      if (wallet.equals(mint) || wallet.equals(owner))
        throw new Error("Automation requires a separate project signer");
      if (!Number.isSafeInteger(job.verifiedSlot) || job.verifiedSlot < 1)
        throw new Error("Automation is missing its verified activation slot");

      const minClaim = safeUnsigned(job.minimumClaimLamports);
      const maximum = safeUnsigned(job.maximumPayoutLamports);
      const reserve = safeUnsigned(job.feeReserveLamports);
      const credit = safeUnsigned(job.creditLamports);
      const owed = credit + carryTotal(job.legCarry);
      if (minClaim === 0n || maximum === 0n || reserve === 0n)
        throw new Error("Automation thresholds and reserves must be positive");

      const { balance, rent } = await walletState(primary, job);
      let operation: Pick<AutomationOperation, "payoutLamports" | "allocatedLamports" | "priorCarry" | "nextCarry" | "legKey">;
      let plan: Awaited<ReturnType<typeof prepareUnsignedTransaction>>;
      let expectedFee: bigint;
      if (job.phase === "claim") {
        if (credit >= minClaim)
          throw new Error("Automation must distribute its funded credit before claiming again");
        expectedFee = automationNetworkFee(CLAIM_COMPUTE_UNITS, microLamports);
        // A claim may spend the gas reserve down to rent, never the SOL owed to the legs.
        if (balance < owed + expectedFee + rent) return null;
        const estimate = await new OnlinePumpSdk(primary).getMinimumDistributableFee(mint, wallet, {
          quoteMint: NATIVE_MINT,
          quoteTokenProgram: TOKEN_PROGRAM_ID,
          payer: wallet,
        });
        if (!estimate.canDistribute ||
          BigInt(estimate.distributableFees.toString()) + credit < minClaim)
          return null;
        const planned = await planPumpFeeClaim(primary, mint, wallet, wallet, {
          ...sol,
          minContextSlot: job.verifiedSlot,
        });
        plan = await prepareUnsignedTransaction(
          primary, wallet, claimInstructions(planned.unsignedTransactionBase64, microLamports), job.verifiedSlot,
        );
        operation = { payoutLamports: "0" };
      } else if (job.phase === "refund") {
        expectedFee = automationNetworkFee(PAYOUT_COMPUTE_UNITS, microLamports);
        if (balance <= expectedFee) return null;
        const refund = balance - expectedFee;
        plan = await prepareUnsignedTransaction(primary, wallet, [
          ...priced(PAYOUT_COMPUTE_UNITS, microLamports),
          SystemProgram.transfer({ fromPubkey: wallet, toPubkey: owner, lamports: refund }),
        ], job.verifiedSlot);
        operation = { payoutLamports: refund.toString() };
      } else if (job.phase === "leg") {
        const target = job.leg;
        const leg = target ? actionLegFor(job.legs, target.key) : null;
        if (!target || !leg) throw new Error("Automation leg is not part of the locked flow");
        const bucket = safeUnsigned(job.legCarry?.[target.key] ?? "0");
        const spend = safeUnsigned(target.lamports);
        if (spend === 0n || spend > bucket || spend > maximum)
          throw new Error("Automation leg spend exceeds its bucket");
        const priorCarry: LegCarry = Object.fromEntries(
          Object.entries(job.legCarry ?? {}).filter(([, value]) => value !== "0"));
        const nextCarry: LegCarry = { ...priorCarry };
        if (bucket - spend > 0n) nextCarry[target.key] = (bucket - spend).toString();
        else delete nextCarry[target.key];
        try {
          const built = await buildActionLeg(primary, {
            mint: job.mint, owner: job.owner, projectWallet: job.projectWallet,
            leg, lamports: spend, minContextSlot: job.verifiedSlot,
          });
          expectedFee = automationNetworkFee(built.units, microLamports);
          // The spend comes from the bucket. Fees and one-time rent come from the gas reserve.
          const minimumBalance = rent > reserve ? rent : reserve;
          // Low gas: let the payout step top the reserve up from new credit before retrying.
          if (balance - owed < minimumBalance + expectedFee + LEG_RENT_BUFFER_LAMPORTS) {
            deferLeg(job.mint, target.key);
            return null;
          }
          // Simulated before signing: a leg that would fail on chain is never sent.
          plan = await prepareUnsignedTransaction(
            primary, wallet, [...priced(built.units, microLamports), ...built.instructions], job.verifiedSlot,
          );
        } catch (error) {
          if (!(error instanceof LegUnavailable) &&
            !(error instanceof Error && /simulation failed|does not fit/.test(error.message)))
            throw error;
          deferLeg(job.mint, target.key);
          return null;
        }
        operation = {
          payoutLamports: spend.toString(),
          priorCarry,
          nextCarry,
          legKey: target.key,
        };
      } else {
        const payout = job.payout ?? await inspectAutomationPayout(primary, job, microLamports);
        if (!payout.transfers.length) return null;
        if (JSON.stringify(payout.priorCarry) !== JSON.stringify(
          Object.fromEntries(Object.entries(job.legCarry ?? {}).filter(([, value]) => value !== "0"))))
          throw new Error("Automation carry changed while planning");
        const allocated = safeUnsigned(payout.allocatedLamports);
        if (allocated > credit || allocated > maximum)
          throw new Error("Automation payout exceeds its verified credit");
        const recipients = new Set(payoutShares(job).filter((share) => share.wallet).map(({ key }) => key));
        const transfers = payout.transfers.map(({ address, lamports }) => {
          if (!recipients.has(address)) throw new Error("Automation payout targets an unknown leg");
          return { recipient: new PublicKey(address), lamports: safeUnsigned(lamports) };
        });
        const sent = transfers.reduce((sum, { lamports }) => sum + lamports, 0n);
        const owedAfter = credit - allocated + carryTotal(payout.nextCarry);
        expectedFee = safeUnsigned(payout.feeLamports);
        const minimumBalance = rent > reserve ? rent : reserve;
        if (balance - sent - expectedFee < owedAfter + minimumBalance) return null;
        plan = await prepareUnsignedTransaction(primary, wallet, [
          ...priced(PAYOUT_COMPUTE_UNITS, microLamports),
          ...transfers.map(({ recipient, lamports }) =>
            SystemProgram.transfer({ fromPubkey: wallet, toPubkey: recipient, lamports })),
        ], job.verifiedSlot);
        operation = {
          payoutLamports: sent.toString(),
          allocatedLamports: allocated.toString(),
          priorCarry: payout.priorCarry,
          nextCarry: payout.nextCarry,
        };
      }

      const transaction = VersionedTransaction.deserialize(
        Buffer.from(plan.unsignedTransactionBase64, "base64"),
      );
      const { value: fee } = await primary.getFeeForMessage(transaction.message, "confirmed");
      if (fee === null) return null;
      // The priority fee is part of the gas accounting above. Refuse if the cluster charges more.
      if (rpcLamports(fee) > expectedFee) throw new Error("Automation network fee exceeds its estimate");
      if (job.phase === "refund" && rpcLamports(fee) !== expectedFee)
        throw new Error("Automation refund fee differs from its estimate");
      const signer = await loadKey(job);
      if (!signer.publicKey.equals(wallet))
        throw new Error("Automation project signer does not match the verified wallet");
      transaction.sign([signer]);
      const wire = Buffer.from(transaction.serialize()).toString("base64");
      return {
        signature: verifySignedPayout(plan.unsignedTransactionBase64, wire),
        wire,
        lastValidBlockHeight: plan.lastValidBlockHeight,
        operation: {
          mint: job.mint,
          projectWallet: job.projectWallet,
          phase: job.phase,
          minimumContextSlot: job.verifiedSlot,
          unsignedTransactionBase64: plan.unsignedTransactionBase64,
          ...operation,
        },
      };
    },
  );
}
