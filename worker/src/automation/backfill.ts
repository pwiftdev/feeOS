import { NATIVE_MINT, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { PublicKey, type Connection, type VersionedTransactionResponse } from "@solana/web3.js";
import { readPumpFeeReceipt } from "../pump/receipts.ts";
import type { AutomationStore, Deployment } from "./store.ts";

// The scan is incremental and resumable. Each tick discovers at most MAX_PAGES pages of new
// signatures (newest to oldest, persisted after every page) and inspects at most BATCH queued
// signatures (oldest to newest). Spam only slows the scan; it never blocks claims or payouts,
// which credit their own receipts. Only the surplus sweep waits for the scan to be current.
export const PAGE_SIZE = 200;
export const MAX_PAGES = 5;
export const BATCH = 25;

export type ScanArchive = Pick<
  Connection,
  "getFirstAvailableBlock" | "getSignaturesForAddress" | "getTransaction"
>;

type ScanStore = Pick<
  AutomationStore,
  "saveDiscovery" | "queued" | "deferQueued" | "settleQueued" | "scanBacklog"
>;

type ScanJob = Pick<
  Deployment,
  "mint" | "projectWallet" | "scanFloorSlot" | "scannedSignature" | "scanHead" | "scanBefore"
>;

export interface ScanProgress {
  // True when discovery reached the cursor and no signature is waiting for inspection.
  current: boolean;
  cursor: string | null;
  discovered: number;
  inspected: number;
  creditedLamports: bigint;
  backlog: number;
}

// Lamports a finalized receipt adds to the project wallet from a matching Pump distribution.
export function receiptCredit(
  receipt: VersionedTransactionResponse,
  input: { signature: string; slot: number; wallet: PublicKey; mint: PublicKey },
) {
  if (!receipt.meta || receipt.slot !== input.slot ||
    receipt.transaction.signatures[0] !== input.signature)
    throw new Error("Automation receipt details are unavailable");
  if (receipt.meta.err) return 0n;
  const keys = receipt.transaction.message.getAccountKeys({
    accountKeysFromLookups: receipt.meta.loadedAddresses,
  });
  const index = Array.from({ length: keys.length }, (_, position) => position)
    .findIndex((position) => keys.get(position)?.equals(input.wallet));
  if (index < 0) return 0n;
  const pre = receipt.meta.preBalances[index], post = receipt.meta.postBalances[index];
  if (!Number.isSafeInteger(pre) || !Number.isSafeInteger(post) || pre < 0 || post < 0)
    throw new Error("Invalid automation receipt balances");
  const growth = BigInt(post) - BigInt(pre);
  if (growth <= 0n) return 0n;
  const gross = readPumpFeeReceipt(receipt, input.mint, input.wallet, {
    mint: NATIVE_MINT, tokenProgram: TOKEN_PROGRAM_ID,
  });
  return gross < growth ? gross : growth;
}

async function discover(
  archive: ScanArchive,
  store: ScanStore,
  job: ScanJob,
  lease: string,
  renew: () => Promise<void>,
  maxPages: number,
) {
  const wallet = new PublicKey(job.projectWallet);
  let cursor = job.scannedSignature;
  let head = job.scanHead;
  let before = job.scanBefore;
  let discovered = 0;
  for (let page = 0; page < maxPages; page++) {
    await renew();
    const signatures = await archive.getSignaturesForAddress(
      wallet,
      { limit: PAGE_SIZE, before: before ?? undefined, until: cursor ?? undefined },
      "finalized",
    );
    const reachedFloor = signatures.some((item) => item.slot < job.scanFloorSlot);
    const complete = signatures.length < PAGE_SIZE || reachedFloor;
    const newHead = head ?? signatures[0]?.signature ?? null;
    // Nothing newer than the cursor.
    if (!newHead) return { current: true, cursor, discovered };
    if (complete && !cursor && !reachedFloor &&
      await archive.getFirstAvailableBlock() > job.scanFloorSlot)
      throw new Error("Automation receipt history is not available from the archival RPC");
    const relevant = signatures
      .filter((item) => !item.err && item.slot >= job.scanFloorSlot)
      .map(({ signature, slot }) => ({ signature, slot }));
    const next = complete
      ? { head: null, before: null, cursor: newHead }
      : { head: newHead, before: signatures.at(-1)!.signature, cursor };
    await store.saveDiscovery(job.mint, lease, {
      expectedCursor: cursor, expectedBefore: before, signatures: relevant, ...next,
    });
    discovered += relevant.length;
    cursor = next.cursor;
    head = next.head;
    before = next.before;
    if (complete) return { current: false, cursor, discovered };
  }
  return { current: false, cursor, discovered };
}

export async function scanAutomationCredits(
  archive: ScanArchive,
  store: ScanStore,
  job: ScanJob,
  lease: string,
  renew: () => Promise<void>,
  limits: { pages?: number; batch?: number } = {},
): Promise<ScanProgress> {
  const wallet = new PublicKey(job.projectWallet);
  const mint = new PublicKey(job.mint);
  const found = await discover(archive, store, job, lease, renew, limits.pages ?? MAX_PAGES);
  let inspected = 0;
  let creditedLamports = 0n;
  for (const { signature, slot } of await store.queued(job.mint, limits.batch ?? BATCH)) {
    await renew();
    let credit: bigint;
    try {
      const receipt = await archive.getTransaction(signature, {
        commitment: "finalized", maxSupportedTransactionVersion: 0,
      });
      if (!receipt) throw new Error("Automation receipt is not available yet");
      credit = receiptCredit(receipt, { signature, slot, wallet, mint });
    } catch {
      // One unreadable receipt must not stop the others. It is retried with backoff.
      await store.deferQueued(job.mint, lease, signature);
      continue;
    }
    await store.settleQueued(job.mint, lease, signature, credit);
    inspected++;
    creditedLamports += credit;
  }
  const backlog = await store.scanBacklog(job.mint);
  return {
    current: found.current && backlog === 0,
    cursor: found.cursor,
    discovered: found.discovered,
    inspected,
    creditedLamports,
    backlog,
  };
}

// Confirms no finalized signature newer than the cursor exists as of a slot at or after the
// balance observation. Used before sweeping surplus SOL into credit.
export async function scanIsCurrentAt(
  archive: Pick<Connection, "getSignaturesForAddress">,
  wallet: string,
  cursor: string,
  minContextSlot: number,
) {
  const newer = await archive.getSignaturesForAddress(
    new PublicKey(wallet),
    { limit: 1, until: cursor, minContextSlot },
    "finalized",
  );
  return newer.length === 0;
}
