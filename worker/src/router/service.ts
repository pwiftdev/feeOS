import { automationRuns, automationTotals } from "../automation/history.ts";
import { sameAfterWalletAdjustments } from "../solana/wallet-adjustments.ts";
import { randomUUID } from "node:crypto";
import { type Connection, PublicKey, VersionedTransaction } from "@solana/web3.js";
import type { Pool } from "pg";
import { ApiError } from "../api/http.ts";
import {
  claimableLamports,
  describeCoin,
  PumpProjectError,
  routeBlocker,
} from "./coin.ts";
import { type Allocation, LegError, type Leg, parseLegs } from "./legs.ts";
import { legTransaction, PlanError, planRun, type PlannedTransaction } from "./plan.ts";

type StepStatus = "pending" | "sent" | "confirmed" | "failed" | "expired";
interface Step extends PlannedTransaction {
  status: StepStatus;
  signature?: string;
  error?: string;
  sentAt?: string;
}
interface StoredAllocation {
  type: string;
  label?: string;
  address?: string;
  bps: number;
  lamports: string;
  skipped: boolean;
  reason?: string;
}
interface RunRow {
  id: string;
  wallet: string;
  mint: string;
  flow_version: number;
  claim_lamports: string;
  allocations: StoredAllocation[];
  steps: Step[];
  status: string;
  created_at: Date;
  updated_at: Date;
}
interface FlowRow {
  wallet: string;
  mint: string;
  name: string;
  symbol: string;
  legs: Leg[];
  version: number;
  updated_at: Date;
}

const storeAllocation = ({ leg, lamports, skipped, reason }: Allocation): StoredAllocation => ({
  type: leg.type,
  ...("label" in leg ? { label: leg.label, address: leg.address } : {}),
  bps: leg.bps,
  lamports: lamports.toString(),
  skipped,
  ...(reason ? { reason } : {}),
});

function publicStep(step: Step, includeTransaction: boolean) {
  return {
    kind: step.kind,
    description: step.description,
    details: step.details,
    status: step.status,
    signature: step.signature ?? null,
    error: step.error ?? null,
    ...(includeTransaction && step.status === "pending"
      ? { transaction: step.transaction }
      : {}),
  };
}

function publicRun(row: RunRow, owner: boolean) {
  return {
    id: row.id,
    wallet: row.wallet,
    mint: row.mint,
    flowVersion: row.flow_version,
    claimLamports: String(row.claim_lamports),
    allocations: row.allocations.map((a) =>
      owner ? a : { ...a, label: a.label, address: a.address },
    ),
    steps: row.steps.map((step) => publicStep(step, owner)),
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function runStatus(steps: Step[]) {
  if (steps.every((s) => s.status === "confirmed")) return "completed";
  const claim = steps[0];
  if (claim.status === "failed" || claim.status === "expired")
    return claim.status === "failed" ? "failed" : "expired";
  if (steps.some((s) => s.status === "pending" || s.status === "sent"))
    return steps.some((s) => s.status !== "pending") ? "running" : "prepared";
  return "partial";
}

function mapError(error: unknown): never {
  if (error instanceof ApiError) throw error;
  if (error instanceof LegError) throw new ApiError(400, error.code);
  if (error instanceof PlanError) throw new ApiError(422, error.code);
  if (error instanceof PumpProjectError) throw new ApiError(422, error.code);
  console.error("Fee router request failed:", error instanceof Error ? error.message : error);
  throw new ApiError(502, "rpc_unavailable");
}

export function createRouterService(pool: Pool, connection: Connection) {
  async function flowRow(wallet: string) {
    const { rows } = await pool.query<FlowRow>(
      "SELECT wallet, mint, name, symbol, legs, version, updated_at FROM feeos_flows WHERE wallet = $1",
      [wallet],
    );
    return rows[0] ?? null;
  }

  async function runRow(id: string, wallet?: string) {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new ApiError(404, "run_not_found");
    const { rows } = await pool.query<RunRow>(
      `SELECT * FROM feeos_runs WHERE id = $1 ${wallet ? "AND wallet = $2" : ""}`,
      wallet ? [id, wallet] : [id],
    );
    if (!rows[0]) throw new ApiError(404, "run_not_found");
    return rows[0];
  }

  async function saveSteps(id: string, steps: Step[]) {
    const status = runStatus(steps);
    const { rows } = await pool.query<RunRow>(
      `UPDATE feeos_runs SET steps = $2, status = $3, updated_at = statement_timestamp()
         WHERE id = $1 RETURNING *`,
      [id, JSON.stringify(steps), status],
    );
    return rows[0];
  }

  // Moves sent steps to confirmed, failed or expired from the chain's view.
  async function refresh(row: RunRow) {
    const steps = row.steps.map((s) => ({ ...s }));
    const sent = steps.filter((s) => s.status === "sent" && s.signature);
    const pendingExpiry = steps.some((s) => s.status === "pending" || s.status === "sent");
    if (!pendingExpiry) return row;
    const height = await connection.getBlockHeight("confirmed");
    if (sent.length) {
      const { value } = await connection.getSignatureStatuses(
        sent.map((s) => s.signature!),
        { searchTransactionHistory: true },
      );
      sent.forEach((step, index) => {
        const status = value[index];
        if (status?.err) {
          step.status = "failed";
          step.error = "The transaction failed on-chain. Nothing in it was applied.";
        } else if (
          status?.confirmationStatus === "confirmed" ||
          status?.confirmationStatus === "finalized"
        ) {
          step.status = "confirmed";
        } else if (!status && height > step.lastValidBlockHeight) {
          step.status = "expired";
          step.error = "The network did not include this transaction before it expired.";
        }
      });
    }
    for (const step of steps)
      if (step.status === "pending" && height > step.lastValidBlockHeight) {
        step.status = "expired";
        step.error = "Not signed and sent in time.";
      }
    const changed = JSON.stringify(steps) !== JSON.stringify(row.steps);
    return changed ? saveSteps(row.id, steps) : row;
  }

  return {
    async coin(mint: PublicKey, viewer?: string) {
      try {
        const { summary } = await describeCoin(connection, mint);
        const claimable =
          summary.mode === "direct"
            ? await claimableLamports(connection, new PublicKey(summary.creator))
            : null;
        return {
          coin: summary,
          claimableLamports: claimable?.toString() ?? null,
          blocker: viewer ? routeBlocker(summary, viewer) : null,
        };
      } catch (error) {
        mapError(error);
      }
    },

    async myFlow(wallet: string) {
      const flow = await flowRow(wallet);
      let claimable: string | null = null;
      try {
        claimable = (await claimableLamports(connection, new PublicKey(wallet))).toString();
      } catch {
        claimable = null;
      }
      return {
        flow: flow && {
          mint: flow.mint,
          name: flow.name,
          symbol: flow.symbol,
          legs: flow.legs,
          version: flow.version,
          updatedAt: flow.updated_at,
        },
        claimableLamports: claimable,
      };
    },

    async saveFlow(wallet: string, input: Record<string, unknown>) {
      try {
        const mint = typeof input.mint === "string" ? new PublicKey(input.mint) : null;
        if (!mint || mint.toBase58() !== input.mint) throw new ApiError(400, "invalid_address");
        // A permanent automation copies its split at enrollment. Editing the flow afterwards
        // would silently diverge from what the worker pays, so it is refused.
        const { rows: automated } = await pool.query<{ state: string }>(
          "SELECT state FROM feeos_automations WHERE mint = $1 AND state <> 'cancelled'",
          [input.mint],
        );
        if (automated[0])
          throw new ApiError(409, automated[0].state === "setup" ? "automation_in_setup" : "automation_locked");
        const legs = parseLegs(input.legs, wallet);
        const { summary } = await describeCoin(connection, mint);
        const blocker = routeBlocker(summary, wallet);
        if (blocker) throw new ApiError(422, blocker);
        const { rows } = await pool.query<FlowRow>(
          `INSERT INTO feeos_flows (wallet, mint, name, symbol, legs)
             VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (wallet) DO UPDATE
             SET mint = EXCLUDED.mint, name = EXCLUDED.name, symbol = EXCLUDED.symbol,
                 legs = EXCLUDED.legs, version = feeos_flows.version + 1,
                 updated_at = statement_timestamp()
           RETURNING wallet, mint, name, symbol, legs, version, updated_at`,
          [wallet, summary.mint, summary.name, summary.symbol, JSON.stringify(legs)],
        );
        const flow = rows[0];
        return {
          flow: {
            mint: flow.mint,
            name: flow.name,
            symbol: flow.symbol,
            legs: flow.legs,
            version: flow.version,
            updatedAt: flow.updated_at,
          },
        };
      } catch (error) {
        if ((error as { code?: string }).code === "23505")
          throw new ApiError(409, "coin_already_routed");
        mapError(error);
      }
    },

    async prepareRun(wallet: string) {
      const flow = await flowRow(wallet);
      if (!flow) throw new ApiError(404, "flow_not_found");
      const { rows: open } = await pool.query<RunRow>(
        "SELECT * FROM feeos_runs WHERE wallet = $1 AND status IN ('prepared', 'running') ORDER BY created_at DESC",
        [wallet],
      );
      for (const row of open) {
        const fresh = await refresh(row);
        if (fresh.status === "running") throw new ApiError(409, "run_in_progress");
        if (fresh.status === "prepared")
          await saveSteps(
            row.id,
            row.steps.map((s) =>
              s.status === "pending"
                ? { ...s, status: "expired" as const, error: "Replaced by a newer run." }
                : s,
            ),
          );
      }
      try {
        const plan = await planRun(connection, {
          wallet,
          mint: flow.mint,
          legs: flow.legs,
        });
        const steps: Step[] = plan.transactions.map((t) => ({ ...t, status: "pending" }));
        const claim = VersionedTransaction.deserialize(Buffer.from(steps[0].transaction, "base64"));
        const { value: simulation } = await connection.simulateTransaction(claim, {
          commitment: "confirmed",
          sigVerify: false,
        });
        if (simulation.err) throw new ApiError(422, "trial_simulation_failed");
        const { rows } = await pool.query<RunRow>(
          `INSERT INTO feeos_runs (id, wallet, mint, flow_version, claim_lamports, allocations, steps, trial_simulated)
             VALUES ($1, $2, $3, $4, $5, $6, $7, true) RETURNING *`,
          [
            randomUUID(),
            wallet,
            flow.mint,
            flow.version,
            plan.claim.toString(),
            JSON.stringify(plan.allocations.map(storeAllocation)),
            JSON.stringify(steps),
          ],
        );
        return { run: publicRun(rows[0], true) };
      } catch (error) {
        mapError(error);
      }
    },

    async submitStep(wallet: string, id: string, index: number, signed: unknown) {
      const row = await refresh(await runRow(id, wallet));
      const step = row.steps[index];
      if (!step) throw new ApiError(404, "step_not_found");
      if (step.status !== "pending") throw new ApiError(409, "step_not_pending");
      if (row.steps.slice(0, index).some((s) => s.status !== "confirmed"))
        throw new ApiError(409, "previous_step_unconfirmed");
      if (typeof signed !== "string" || signed.length > 2000)
        throw new ApiError(400, "invalid_transaction");
      let transaction: VersionedTransaction;
      try {
        transaction = VersionedTransaction.deserialize(Buffer.from(signed, "base64"));
      } catch {
        throw new ApiError(400, "invalid_transaction");
      }
      if (!sameAfterWalletAdjustments(Buffer.from(step.message, "base64"), transaction.message.serialize()))
        throw new ApiError(400, "transaction_mismatch");
      const signatureBytes = transaction.signatures[0];
      if (!signatureBytes || signatureBytes.every((byte) => byte === 0))
        throw new ApiError(400, "transaction_unsigned");
      let signature: string;
      try {
        signature = await connection.sendRawTransaction(transaction.serialize(), {
          skipPreflight: false,
          preflightCommitment: "confirmed",
          maxRetries: 5,
        });
      } catch (error) {
        const text = error instanceof Error ? error.message : "";
        const steps = row.steps.map((s, i) =>
          i === index
            ? {
                ...s,
                status: "failed" as const,
                error: /insufficient|0x1\b/i.test(text)
                  ? "Your wallet does not have enough SOL for this step and its network fee."
                  : /slippage|0x1772|TooMuch|exceeds/i.test(text)
                    ? "The price moved beyond the allowed slippage. Nothing was spent."
                    : "The network rejected this transaction in simulation. Nothing was spent.",
              }
            : s,
        );
        console.error("Router send failed:", text.slice(0, 300));
        return { run: publicRun(await saveSteps(id, steps), true) };
      }
      const steps = row.steps.map((s, i) =>
        i === index
          ? { ...s, status: "sent" as const, signature, sentAt: new Date().toISOString() }
          : s,
      );
      return { run: publicRun(await saveSteps(id, steps), true) };
    },

    async run(wallet: string, id: string) {
      try {
        return { run: publicRun(await refresh(await runRow(id, wallet)), true) };
      } catch (error) {
        mapError(error);
      }
    },

    // Rebuilds the steps that did not land after a confirmed claim, with the same amounts.
    async retryRun(wallet: string, id: string) {
      const row = await refresh(await runRow(id, wallet));
      if (row.steps[0]?.status !== "confirmed") throw new ApiError(409, "claim_not_confirmed");
      if (row.steps.some((s) => s.status === "sent")) throw new ApiError(409, "run_in_progress");
      const { summary } = await describeCoin(connection, new PublicKey(row.mint)).catch(mapError);
      const steps: Step[] = [...row.steps];
      try {
        for (let i = 1; i < steps.length; i++) {
          const step = steps[i];
          if (step.status === "confirmed") continue;
          const allocation = row.allocations.find(
            (a) =>
              !a.skipped &&
              ((step.kind === "buyback" && a.type === "buyback_burn") ||
                (step.kind === "liquidity" && a.type === "liquidity") ||
                (step.kind === "usdc" &&
                  a.type === "usdc" &&
                  step.details.recipient === a.address)),
          );
          if (!allocation) continue;
          const leg =
            allocation.type === "usdc"
              ? ({ type: "usdc", label: allocation.label!, address: allocation.address!, bps: allocation.bps } as const)
              : ({ type: allocation.type as "buyback_burn" | "liquidity", bps: allocation.bps } as const);
          const tx = await legTransaction(
            connection,
            summary,
            new PublicKey(wallet),
            leg,
            BigInt(allocation.lamports),
          );
          if (tx) steps[i] = { ...tx, status: "pending" };
        }
      } catch (error) {
        mapError(error);
      }
      return { run: publicRun(await saveSteps(id, steps), true) };
    },

    async myRuns(wallet: string) {
      const { rows } = await pool.query<RunRow>(
        // Runs whose claim was never signed and sent are not activity.
        `SELECT * FROM feeos_runs
          WHERE wallet = $1 AND steps->0->>'status' <> 'pending'
          ORDER BY created_at DESC LIMIT 100`,
        [wallet],
      );
      const automated = await automationRuns(pool, { owner: wallet });
      const runs = [...rows.map((row) => publicRun(row, false)), ...automated]
        .sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt));
      return { runs };
    },

    async explorer() {
      const { rows } = await pool.query(
        `SELECT f.mint, f.name, f.symbol, f.wallet, f.legs, f.updated_at,
                COUNT(r.id) FILTER (WHERE r.steps->0->>'status' = 'confirmed')::int AS runs,
                COALESCE(SUM(r.claim_lamports) FILTER (WHERE r.steps->0->>'status' = 'confirmed'), 0)::text AS routed,
                MAX(r.created_at) FILTER (WHERE r.steps->0->>'status' = 'confirmed') AS last_run
           FROM feeos_flows f LEFT JOIN feeos_runs r ON r.wallet = f.wallet
          GROUP BY f.wallet
          ORDER BY COALESCE(SUM(r.claim_lamports) FILTER (WHERE r.steps->0->>'status' = 'confirmed'), 0) DESC,
                   f.updated_at DESC
          LIMIT 200`,
      );
      const auto = await automationTotals(pool);
      return {
        flows: rows.map((r) => ({
          ...r,
          runs: r.runs + (auto.get(r.mint)?.runs ?? 0),
          routed: (BigInt(r.routed) + BigInt(auto.get(r.mint)?.routed ?? 0)).toString(),
          last_run: [r.last_run, auto.get(r.mint)?.last].filter(Boolean).sort((a, b) => +new Date(b) - +new Date(a))[0] ?? null,
        })).map((r) => ({
          mint: r.mint,
          name: r.name,
          symbol: r.symbol,
          creator: r.wallet,
          legs: r.legs,
          runs: r.runs,
          routedLamports: r.routed,
          lastRunAt: r.last_run,
          updatedAt: r.updated_at,
        })),
      };
    },

    async explorerCoin(mint: string) {
      const { rows } = await pool.query<FlowRow>(
        "SELECT wallet, mint, name, symbol, legs, version, updated_at FROM feeos_flows WHERE mint = $1",
        [mint],
      );
      const flow = rows[0];
      if (!flow) throw new ApiError(404, "flow_not_found");
      const { rows: runs } = await pool.query<RunRow>(
        `SELECT * FROM feeos_runs WHERE wallet = $1 AND steps->0->>'status' IN ('confirmed', 'sent')
          ORDER BY created_at DESC LIMIT 100`,
        [flow.wallet],
      );
      return {
        flow: {
          mint: flow.mint,
          name: flow.name,
          symbol: flow.symbol,
          creator: flow.wallet,
          legs: flow.legs,
          version: flow.version,
          updatedAt: flow.updated_at,
        },
        runs: [...runs.map((row) => publicRun(row, false)), ...(await automationRuns(pool, { mint }))]
          .sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt)),
      };
    },
  };
}

export type RouterService = ReturnType<typeof createRouterService>;
