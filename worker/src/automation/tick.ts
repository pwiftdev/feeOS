import { PublicKey, type Connection } from "@solana/web3.js";
import type { TransactionChain } from "../solana/recovery.ts";
import { scanAutomationCredits, scanIsCurrentAt, type ScanArchive, type ScanProgress } from "./backfill.ts";
import {
  automationGas,
  inspectAutomationPayout,
  type AutomationJob,
  type AutomationOperation,
  verifyAutomationEffect,
  verifyAutomationOutcome,
} from "./engine-solana.ts";
import { advanceAutomationStep, type AutomationStepResult } from "./engine.ts";
import { readyActionLeg } from "./legs.ts";
import type { AutomationStore, Deployment } from "./store.ts";

// Surplus below this stays as gas; avoids sweeping dust on every tick.
export const SWEEP_MINIMUM_LAMPORTS = 1_000_000n;
// Credit below the claim threshold is still paid out once no payout has happened for this long.
export const IDLE_FLUSH_MS = 7 * 24 * 60 * 60 * 1000;

type Level = "info" | "warn" | "error";

// Structured, key-free log lines. Error messages are not logged because RPC errors can include
// provider URLs with credentials; the error class and code are enough to triage.
export function logAutomation(level: Level, event: string, fields: { mint?: string; error?: unknown; [key: string]: unknown } = {}) {
  const { error, ...rest } = fields;
  const line: Record<string, unknown> = { ts: new Date().toISOString(), level, event, ...rest };
  if (error !== undefined) {
    line.errorClass = error instanceof Error ? error.name : typeof error;
    const code = (error as { code?: unknown } | null)?.code;
    if (typeof code === "string" || typeof code === "number") line.errorCode = code;
  }
  (level === "error" ? console.error : console.log)(JSON.stringify(line));
}

export function lowGas(row: Pick<Deployment, "feeReserveLamports" | "gasTargetLamports">, gas: bigint) {
  const reserve = BigInt(row.feeReserveLamports);
  return gas < reserve + (BigInt(row.gasTargetLamports) - reserve) / 2n;
}

function toJob(row: Deployment, phase: AutomationJob["phase"], verifiedSlot: number): AutomationJob {
  return {
    mint: row.mint,
    owner: row.owner,
    projectWallet: row.projectWallet,
    legs: row.legs,
    verifiedSlot,
    minimumClaimLamports: row.minimumClaimLamports,
    maximumPayoutLamports: row.maximumPayoutLamports,
    feeReserveLamports: row.feeReserveLamports,
    creditLamports: row.creditLamports,
    legCarry: row.legCarry,
    phase,
  };
}

export interface TickDependencies {
  store: AutomationStore;
  chain: TransactionChain<AutomationJob, AutomationOperation, Parameters<typeof verifyAutomationEffect>[0]>;
  primary: Connection;
  archival: ScanArchive & Pick<Connection, "getBalanceAndContext">;
  sendingAllowed: boolean;
  priorityMicroLamports?: number;
  now?: () => number;
}

export async function runAutomationTick(
  deps: TickDependencies,
  { job: row, lease }: { job: Deployment; lease: string },
): Promise<{ result: AutomationStepResult; delaySeconds: number; scan: ScanProgress | null }> {
  const { store, chain, primary, archival } = deps;
  const now = deps.now ?? Date.now;
  const mint = row.mint;
  const renew = () => store.renew(mint, lease);
  const allowSending = deps.sendingAllowed && !row.paused;

  if (row.state === "cancelled") {
    if (row.cancelledSlot === null) throw new Error("Cancelled automation is missing its slot");
    const result = await advanceAutomationStep({
      journal: store.journal<AutomationOperation>(mint),
      chain, lease,
      build: async () => toJob(row, "refund", row.cancelledSlot!),
      verifyEffect: verifyAutomationEffect,
      verifyOutcome: verifyAutomationOutcome,
      allowSending,
    });
    return { result, delaySeconds: result === "idle" ? 300 : 10, scan: null };
  }

  const verifiedSlot = row.verifiedSlot;
  if (verifiedSlot === null) throw new Error("Automation enrollment is missing its verified slot");

  // The scan is best effort per tick. It never gates claims or payouts.
  let scan: ScanProgress | null = null;
  try {
    scan = await scanAutomationCredits(archival, store, row, lease, renew);
    if (scan.inspected || scan.discovered)
      logAutomation("info", "scan_progress", {
        mint, discovered: scan.discovered, inspected: scan.inspected,
        credited: scan.creditedLamports.toString(), backlog: scan.backlog,
      });
  } catch (error) {
    logAutomation("warn", "scan_deferred", { mint, error });
  }

  const result = await advanceAutomationStep({
    journal: store.journal<AutomationOperation>(mint),
    chain, lease,
    build: async () => {
      await renew();
      let fresh = await store.load(mint);
      if (!fresh || fresh.state !== "active") return null;
      let job = toJob(fresh, "claim", verifiedSlot);
      const gas = await automationGas(primary, job);
      await store.observeGas(mint, lease, gas, lowGas(fresh, gas));

      // Excess SOL above the gas target (over-funding, top-ups, anything the scan cannot
      // attribute) is credited and paid through the locked split.
      const target = BigInt(fresh.gasTargetLamports);
      const cursor = fresh.scannedSignature;
      if (scan?.current && cursor && gas - target >= SWEEP_MINIMUM_LAMPORTS) {
        const { context, value } = await archival.getBalanceAndContext(new PublicKey(fresh.projectWallet), {
          commitment: "finalized", minContextSlot: verifiedSlot,
        });
        const owed = BigInt(fresh.creditLamports) +
          Object.values(fresh.legCarry).reduce((sum, amount) => sum + BigInt(amount), 0n);
        const surplus = BigInt(value) - owed - target;
        if (surplus >= SWEEP_MINIMUM_LAMPORTS &&
          await scanIsCurrentAt(archival, fresh.projectWallet, cursor, context.slot) &&
          await store.sweep(mint, lease, cursor, surplus)) {
          logAutomation("info", "surplus_swept", { mint, lamports: surplus.toString() });
          fresh = (await store.load(mint))!;
          job = toJob(fresh, "claim", verifiedSlot);
        }
      }

      // Spend action-leg buckets (buyback, USDC, liquidity, holder rewards) first, one per tick.
      const leg = readyActionLeg(fresh, now());
      if (leg) return { ...job, phase: "leg", leg };

      const credit = BigInt(fresh.creditLamports);
      const lastPayout = (fresh.lastPayoutAt ?? fresh.activatedAt)?.getTime() ?? now();
      const flush = credit > 0n && now() - lastPayout >= IDLE_FLUSH_MS;
      if (credit < BigInt(fresh.minimumClaimLamports) && !flush) return job;

      const plan = await inspectAutomationPayout(primary, { ...job, phase: "payout" }, deps.priorityMicroLamports);
      if (!plan.transfers.length) {
        if (plan.allocatedLamports !== "0" || JSON.stringify(plan.nextCarry) !== JSON.stringify(plan.priorCarry)) {
          await store.carryForward(mint, lease, BigInt(plan.allocatedLamports), plan.priorCarry, plan.nextCarry);
          logAutomation("info", "payout_carried", {
            mint, allocated: plan.allocatedLamports, topup: plan.topupLamports,
          });
        }
        return null;
      }
      return { ...job, phase: "payout", payout: plan };
    },
    verifyEffect: verifyAutomationEffect,
    verifyOutcome: verifyAutomationOutcome,
    allowSending,
  });

  let delaySeconds = result === "idle" ? 60 : result === "finalized" ? 10 : 4;
  if (row.paused) delaySeconds = 300;
  else if (scan && !scan.current) delaySeconds = Math.min(delaySeconds, 5);
  return { result, delaySeconds, scan };
}
