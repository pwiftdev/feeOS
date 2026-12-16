import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import type { SignedAttempt, TransactionJournal } from "../solana/recovery.ts";
import type { Leg } from "../router/legs.ts";

export type DeploymentState = "setup" | "active" | "blocked" | "cancelled";
export type LegCarry = Record<string, string>;

export interface Deployment {
  mint: string;
  owner: string;
  projectWallet: string;
  encryptedKey: string;
  keyVersion: number;
  flowVersion: number;
  trialRun: string;
  legs: Leg[];
  minimumClaimLamports: string;
  maximumPayoutLamports: string;
  feeReserveLamports: string;
  gasTargetLamports: string;
  creditLamports: string;
  legCarry: LegCarry;
  scanFloorSlot: number;
  scannedSignature: string | null;
  scanHead: string | null;
  scanBefore: string | null;
  state: DeploymentState;
  paused: boolean;
  consecutiveFailures: number;
  consecutiveErrors: number;
  gasLamports: string | null;
  lowGas: boolean;
  lastPayoutAt: Date | null;
  verifiedSlot: number | null;
  activatedAt: Date | null;
  cancelledAt: Date | null;
  cancelledSlot: number | null;
  refundedAt: Date | null;
  note: string | null;
}

type Row = Omit<Deployment, "verifiedSlot" | "scanFloorSlot" | "cancelledSlot"> & {
  verifiedSlot: string | null;
  scanFloorSlot: string;
  cancelledSlot: string | null;
};

// After this many consecutive on-chain failures the deployment stops and needs an operator.
export const MAX_CONSECUTIVE_FAILURES = 5;
export const LEASE_SECONDS = 120;

const columns = `a.mint, a.owner_wallet AS owner, a.project_wallet AS "projectWallet",
  a.encrypted_key AS "encryptedKey", a.key_version AS "keyVersion", a.flow_version AS "flowVersion",
  a.trial_run AS "trialRun", a.legs, a.minimum_claim_lamports AS "minimumClaimLamports",
  a.maximum_payout_lamports AS "maximumPayoutLamports",
  a.fee_reserve_lamports AS "feeReserveLamports", a.gas_target_lamports AS "gasTargetLamports",
  a.credit_lamports AS "creditLamports", a.leg_carry AS "legCarry",
  a.scan_floor_slot AS "scanFloorSlot", a.scanned_signature AS "scannedSignature",
  a.scan_head AS "scanHead", a.scan_before AS "scanBefore", a.state, a.paused,
  a.consecutive_failures AS "consecutiveFailures", a.consecutive_errors AS "consecutiveErrors",
  a.gas_lamports AS "gasLamports", a.low_gas AS "lowGas", a.last_payout_at AS "lastPayoutAt",
  a.verified_slot AS "verifiedSlot", a.activated_at AS "activatedAt",
  a.cancelled_at AS "cancelledAt", a.cancelled_slot AS "cancelledSlot", a.refunded_at AS "refundedAt",
  a.note`;

const slot = (value: string | null) => (value === null ? null : Number(value));

function deployment(row: Row | undefined): Deployment | null {
  return row
    ? {
        ...row,
        verifiedSlot: slot(row.verifiedSlot),
        scanFloorSlot: Number(row.scanFloorSlot),
        cancelledSlot: slot(row.cancelledSlot),
      }
    : null;
}

export class LeaseLost extends Error {
  constructor() {
    super("Automation lease or transaction attempt changed");
    this.name = "LeaseLost";
  }
}

const requireOne = (rowCount: number | null) => {
  if (rowCount !== 1) throw new LeaseLost();
};

// The worker may act on a row only while it holds an unexpired lease.
const held = "mint = $1 AND lease = $2 AND lease_until > clock_timestamp()";

export interface DiscoveredSignature {
  signature: string;
  slot: number;
}

export function automationStore(pool: Pool) {
  async function get(owner: string, mint: string) {
    const { rows } = await pool.query<Row>(
      `SELECT ${columns} FROM feeos_automations a WHERE a.owner_wallet = $1 AND a.mint = $2`,
      [owner, mint],
    );
    return deployment(rows[0]);
  }

  async function load(mint: string) {
    const { rows } = await pool.query<Row>(
      `SELECT ${columns} FROM feeos_automations a WHERE a.mint = $1`,
      [mint],
    );
    return deployment(rows[0]);
  }

  return {
    get,
    load,
    async list(owner: string) {
      const { rows } = await pool.query<Row>(
        `SELECT ${columns} FROM feeos_automations a WHERE a.owner_wallet = $1 ORDER BY a.activated_at DESC NULLS FIRST, a.mint`,
        [owner],
      );
      return rows.flatMap((row) => deployment(row) ?? []);
    },
    async register(
      input: Pick<Deployment, "mint" | "owner" | "projectWallet" | "encryptedKey" | "keyVersion" | "flowVersion" | "trialRun" | "legs"> & {
        minimumClaimLamports: number;
        maximumPayoutLamports: number;
        feeReserveLamports: number;
        gasTargetLamports: number;
        scanFloorSlot: number;
      },
    ) {
      const { rows } = await pool.query<Row>(
        `INSERT INTO feeos_automations AS a (mint, owner_wallet, project_wallet, encrypted_key, key_version,
           flow_version, trial_run, legs, minimum_claim_lamports, maximum_payout_lamports, fee_reserve_lamports,
           gas_target_lamports, scan_floor_slot)
         SELECT f.mint, f.wallet, $5, $6, $11, f.version, r.id, $7, $8, $9, $10, $12, $13
         FROM feeos_flows f JOIN feeos_runs r ON r.wallet = f.wallet AND r.flow_version = f.version AND r.mint = f.mint
         WHERE f.wallet = $1 AND f.mint = $2 AND f.version = $3 AND r.id = $4 AND r.status = 'completed' AND r.trial_simulated
         FOR UPDATE OF f
         ON CONFLICT (mint) DO NOTHING RETURNING ${columns}`,
        [input.owner, input.mint, input.flowVersion, input.trialRun, input.projectWallet,
          input.encryptedKey, JSON.stringify(input.legs), input.minimumClaimLamports,
          input.maximumPayoutLamports, input.feeReserveLamports, input.keyVersion,
          input.gasTargetLamports, input.scanFloorSlot],
      );
      return deployment(rows[0]) ?? get(input.owner, input.mint);
    },
    async activate(owner: string, mint: string, verifiedSlot: number) {
      const { rows } = await pool.query<Row>(
        `UPDATE feeos_automations a SET state = 'active',
           verified_slot = $3, activated_at = statement_timestamp(), next_check = statement_timestamp()
         WHERE owner_wallet = $1 AND mint = $2 AND state = 'setup'
         RETURNING ${columns}`,
        [owner, mint, verifiedSlot],
      );
      return deployment(rows[0]) ?? get(owner, mint);
    },
    // Cancel is possible only during setup. The worker then refunds the funding to the owner.
    // finalizedBlockHeight proves any prepared lock message has expired and can no longer land.
    async cancel(owner: string, mint: string, cancelledSlot: number, finalizedBlockHeight: number) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const locked = await client.query<{ pending: boolean }>(
          `SELECT EXISTS (SELECT 1 FROM feeos_automation_setup_messages m
             WHERE m.mint = a.mint AND m.step = 'lock' AND m.last_valid_block_height >= $3) AS pending
           FROM feeos_automations a WHERE a.owner_wallet = $1 AND a.mint = $2 AND a.state = 'setup'
           FOR UPDATE`,
          [owner, mint, finalizedBlockHeight],
        );
        if (!locked.rows[0] || locked.rows[0].pending) {
          await client.query("ROLLBACK");
          return { cancelled: null, lockPending: !!locked.rows[0]?.pending };
        }
        const { rows } = await client.query<Row>(
          `UPDATE feeos_automations a SET state = 'cancelled', cancelled_at = statement_timestamp(),
             cancelled_slot = $3, next_check = statement_timestamp(),
             note = 'Cancelled before the permanent redirect. The funding is being returned.'
           WHERE owner_wallet = $1 AND mint = $2 AND state = 'setup'
           RETURNING ${columns}`,
          [owner, mint, cancelledSlot],
        );
        if (rows[0]) {
          await client.query("DELETE FROM feeos_automation_setup_messages WHERE mint = $1", [mint]);
          await client.query(
            "INSERT INTO feeos_automation_audit (mint, actor, action) VALUES ($1, $2, 'cancel')",
            [mint, `owner:${owner}`],
          );
        }
        await client.query("COMMIT");
        return { cancelled: deployment(rows[0]), lockPending: false };
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },
    // Records a setup message only while the deployment is still in setup (serialized with cancel).
    async saveSetupMessage(mint: string, step: "create" | "lock", message: string, lastValidBlockHeight: number) {
      const { rowCount } = await pool.query(
        `WITH owned AS (
           SELECT mint FROM feeos_automations WHERE mint = $1 AND state = 'setup' FOR UPDATE
         )
         INSERT INTO feeos_automation_setup_messages (mint, step, message, last_valid_block_height)
         SELECT owned.mint, $2, $3, $4 FROM owned
         ON CONFLICT (mint, step) DO UPDATE SET
           message = EXCLUDED.message, last_valid_block_height = EXCLUDED.last_valid_block_height`,
        [mint, step, message, lastValidBlockHeight],
      );
      return rowCount === 1;
    },
    // Keep a full snapshot (including the encrypted key) and free the mint for a new enrollment.
    async archiveRefunded(mint: string, actor: string) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const { rows } = await client.query<{ snapshot: unknown }>(
          `SELECT jsonb_build_object(
             'deployment', to_jsonb(a),
             'attempts', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM feeos_automation_attempts t WHERE t.mint = a.mint), '[]'),
             'credits', COALESCE((SELECT jsonb_agg(to_jsonb(c)) FROM feeos_automation_external_credits c WHERE c.mint = a.mint), '[]')
           ) AS snapshot
           FROM feeos_automations a WHERE a.mint = $1 AND a.state = 'cancelled' AND a.refunded_at IS NOT NULL
           FOR UPDATE`,
          [mint],
        );
        if (!rows[0]) {
          await client.query("ROLLBACK");
          return false;
        }
        await client.query("INSERT INTO feeos_automation_archive (mint, snapshot) VALUES ($1, $2)", [mint, rows[0].snapshot]);
        for (const table of ["feeos_automation_attempts", "feeos_automation_external_credits",
          "feeos_automation_scan_queue", "feeos_automation_setup_messages"])
          await client.query(`DELETE FROM ${table} WHERE mint = $1`, [mint]);
        await client.query("DELETE FROM feeos_automations WHERE mint = $1", [mint]);
        await client.query(
          "INSERT INTO feeos_automation_audit (mint, actor, action) VALUES ($1, $2, 'archive')",
          [mint, actor],
        );
        await client.query("COMMIT");
        return true;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },
    async ready(fingerprint: string) {
      const { rowCount } = await pool.query(
        `SELECT 1 FROM feeos_automation_workers WHERE key_fingerprint = $1
         AND ready_at > clock_timestamp() - interval '90 seconds'`,
        [fingerprint],
      );
      return rowCount === 1;
    },
    async heartbeat(fingerprint: string) {
      await pool.query(
        `INSERT INTO feeos_automation_workers (key_fingerprint, ready_at) VALUES ($1, clock_timestamp())
         ON CONFLICT (key_fingerprint) DO UPDATE SET ready_at = EXCLUDED.ready_at`,
        [fingerprint],
      );
    },
    // The database kill switch. A missing row means sending is disabled.
    async sendingEnabled() {
      const { rows } = await pool.query<{ enabled: boolean }>(
        "SELECT sending_enabled AS enabled FROM feeos_automation_control WHERE id",
      );
      return rows[0]?.enabled === true;
    },
    async acquire() {
      const lease = randomUUID();
      const { rows } = await pool.query<Row>(
        `WITH next AS (
           SELECT mint FROM feeos_automations
           WHERE (state = 'active' OR (state = 'cancelled' AND refunded_at IS NULL))
             AND next_check <= clock_timestamp()
             AND (lease_until IS NULL OR lease_until <= clock_timestamp())
           ORDER BY next_check, mint LIMIT 1 FOR UPDATE SKIP LOCKED
         )
         UPDATE feeos_automations a SET lease = $1,
           lease_until = clock_timestamp() + make_interval(secs => $2)
         FROM next WHERE a.mint = next.mint RETURNING ${columns}`,
        [lease, LEASE_SECONDS],
      );
      const job = deployment(rows[0]);
      return job && { job, lease };
    },
    async renew(mint: string, lease: string) {
      const { rowCount } = await pool.query(
        `UPDATE feeos_automations SET lease_until = clock_timestamp() + make_interval(secs => $3)
         WHERE ${held}`,
        [mint, lease, LEASE_SECONDS],
      );
      requireOne(rowCount);
    },
    // Exponential backoff: the longer of the requested delay and the failure/error backoff.
    async release(mint: string, lease: string, delaySeconds: number, outcome: { error?: boolean; note?: string } = {}) {
      await pool.query(
        `UPDATE feeos_automations SET lease = NULL, lease_until = NULL,
           consecutive_errors = CASE WHEN $4 THEN consecutive_errors + 1 ELSE 0 END,
           next_check = clock_timestamp() + make_interval(secs => GREATEST($3::double precision,
             CASE WHEN $4 THEN LEAST(3600, 15 * power(2, LEAST(consecutive_errors + 1, 12))) ELSE 0 END,
             CASE WHEN consecutive_failures > 0 THEN LEAST(3600, 30 * power(2, LEAST(consecutive_failures, 12))) ELSE 0 END)),
           note = COALESCE($5, note)
         WHERE ${held}`,
        [mint, lease, delaySeconds, outcome.error === true, outcome.note ?? null],
      );
    },
    async observeGas(mint: string, lease: string, gasLamports: bigint, lowGas: boolean) {
      const { rowCount } = await pool.query(
        `UPDATE feeos_automations SET gas_lamports = $3, low_gas = $4, gas_checked_at = clock_timestamp()
         WHERE ${held}`,
        [mint, lease, gasLamports.toString(), lowGas],
      );
      requireOne(rowCount);
    },

    // --- Incremental receipt scan -------------------------------------------------------------
    async saveDiscovery(
      mint: string,
      lease: string,
      page: {
        expectedCursor: string | null;
        expectedBefore: string | null;
        signatures: DiscoveredSignature[];
        head: string | null;
        before: string | null;
        cursor: string | null;
      },
    ) {
      const { rows } = await pool.query<{ mint: string }>(
        `WITH owned AS (
           SELECT mint FROM feeos_automations
           WHERE ${held} AND scanned_signature IS NOT DISTINCT FROM $3
             AND scan_before IS NOT DISTINCT FROM $4
           FOR UPDATE
         ), queued AS (
           INSERT INTO feeos_automation_scan_queue (signature, mint, slot)
           SELECT entry.signature, owned.mint, entry.slot
           FROM owned CROSS JOIN jsonb_to_recordset($5::jsonb) AS entry(signature text, slot bigint)
           WHERE NOT EXISTS (SELECT 1 FROM feeos_automation_attempts t WHERE t.signature = entry.signature)
             AND NOT EXISTS (SELECT 1 FROM feeos_automation_external_credits c WHERE c.signature = entry.signature)
           ON CONFLICT (signature) DO NOTHING
         )
         UPDATE feeos_automations a SET scan_head = $6, scan_before = $7, scanned_signature = $8
         FROM owned WHERE a.mint = owned.mint RETURNING a.mint`,
        [mint, lease, page.expectedCursor, page.expectedBefore, JSON.stringify(page.signatures),
          page.head, page.before, page.cursor],
      );
      if (!rows[0]) throw new LeaseLost();
    },
    async queued(mint: string, limit: number) {
      const { rows } = await pool.query<{ signature: string; slot: string }>(
        `SELECT signature, slot FROM feeos_automation_scan_queue
         WHERE mint = $1 AND next_try <= clock_timestamp()
         ORDER BY slot, signature LIMIT $2`,
        [mint, limit],
      );
      return rows.map((row) => ({ signature: row.signature, slot: Number(row.slot) }));
    },
    async deferQueued(mint: string, lease: string, signature: string) {
      await pool.query(
        `UPDATE feeos_automation_scan_queue q SET tries = q.tries + 1,
           next_try = clock_timestamp() + make_interval(secs => LEAST(3600, 10 * power(2, LEAST(q.tries, 12))))
         FROM feeos_automations a
         WHERE q.signature = $3 AND q.mint = a.mint AND a.mint = $1 AND a.lease = $2
           AND a.lease_until > clock_timestamp()`,
        [mint, lease, signature],
      );
    },
    // Records the inspected signature and its credit (0 for unrelated transactions) atomically.
    async settleQueued(mint: string, lease: string, signature: string, creditLamports: bigint) {
      if (creditLamports < 0n) throw new Error("Invalid scanned credit");
      const { rows } = await pool.query<{ credit: string }>(
        `WITH owned AS (
           SELECT mint FROM feeos_automations WHERE ${held} FOR UPDATE
         ), removed AS (
           DELETE FROM feeos_automation_scan_queue q USING owned
           WHERE q.mint = owned.mint AND q.signature = $3 RETURNING q.signature
         ), credited AS (
           INSERT INTO feeos_automation_external_credits (signature, mint, kind, amount_lamports)
           SELECT removed.signature, $1, 'pump', $4::bigint FROM removed
           WHERE $4::bigint > 0
             AND NOT EXISTS (SELECT 1 FROM feeos_automation_attempts t WHERE t.signature = $3)
           ON CONFLICT (signature) DO NOTHING RETURNING amount_lamports
         )
         UPDATE feeos_automations a
         SET credit_lamports = a.credit_lamports + (SELECT COALESCE(SUM(amount_lamports), 0) FROM credited)
         FROM owned WHERE a.mint = owned.mint RETURNING a.credit_lamports AS credit`,
        [mint, lease, signature, creditLamports.toString()],
      );
      if (!rows[0]) throw new LeaseLost();
      return rows[0].credit;
    },
    async scanBacklog(mint: string) {
      const { rows } = await pool.query<{ count: string }>(
        "SELECT COUNT(*) AS count FROM feeos_automation_scan_queue WHERE mint = $1",
        [mint],
      );
      return Number(rows[0].count);
    },
    // Surplus SOL above credit + carry + gas target becomes credit, but only while the scan is
    // provably current for the cursor the caller checked; otherwise an unscanned Pump receipt could
    // be counted twice.
    async sweep(mint: string, lease: string, expectedCursor: string, amountLamports: bigint) {
      if (amountLamports <= 0n) throw new Error("Invalid sweep amount");
      const { rowCount } = await pool.query(
        `WITH owned AS (
           SELECT mint FROM feeos_automations
           WHERE ${held} AND state = 'active' AND scanned_signature = $3 AND scan_head IS NULL
             AND NOT EXISTS (SELECT 1 FROM feeos_automation_scan_queue q WHERE q.mint = $1)
             AND NOT EXISTS (SELECT 1 FROM feeos_automation_attempts t WHERE t.mint = $1 AND t.state = 'pending')
           FOR UPDATE
         ), recorded AS (
           INSERT INTO feeos_automation_external_credits (signature, mint, kind, amount_lamports)
           SELECT 'sweep:' || gen_random_uuid(), mint, 'sweep', $4::bigint FROM owned
           RETURNING amount_lamports
         )
         UPDATE feeos_automations a SET credit_lamports = a.credit_lamports + recorded.amount_lamports
         FROM recorded WHERE a.mint = $1`,
        [mint, lease, expectedCursor, amountLamports.toString()],
      );
      return rowCount === 1;
    },
    // Moves allocated credit into per-leg carry without a transaction (every leg was below rent).
    async carryForward(mint: string, lease: string, allocatedLamports: bigint, priorCarry: LegCarry, nextCarry: LegCarry) {
      const { rowCount } = await pool.query(
        `UPDATE feeos_automations SET credit_lamports = credit_lamports - $3::bigint, leg_carry = $5::jsonb
         WHERE ${held} AND state = 'active' AND credit_lamports >= $3::bigint AND leg_carry = $4::jsonb
           AND NOT EXISTS (SELECT 1 FROM feeos_automation_attempts t WHERE t.mint = $1 AND t.state = 'pending')`,
        [mint, lease, allocatedLamports.toString(), JSON.stringify(priorCarry), JSON.stringify(nextCarry)],
      );
      requireOne(rowCount);
    },
    journal<Operation extends { phase: "claim" | "payout" | "leg" | "refund"; allocatedLamports?: string; priorCarry?: LegCarry }>(
      mint: string,
    ): TransactionJournal<Operation, { lamports: string }> {
      const validLease = `${held} AND state IN ('active', 'cancelled')`;
      return {
        async pending() {
          const { rows } = await pool.query<
            Omit<SignedAttempt<Operation>, "lastValidBlockHeight"> & { lastValidBlockHeight: string }
          >(
            `SELECT signature, wire, last_valid_block_height AS "lastValidBlockHeight", operation
             FROM feeos_automation_attempts WHERE mint = $1 AND state = 'pending'`,
            [mint],
          );
          return rows[0] ? { ...rows[0], lastValidBlockHeight: Number(rows[0].lastValidBlockHeight) } : null;
        },
        async fence(lease) {
          const { rowCount } = await pool.query(
            `SELECT 1 FROM feeos_automations WHERE ${validLease}`,
            [mint, lease],
          );
          requireOne(rowCount);
        },
        async queue(lease, attempt) {
          const { operation } = attempt;
          const { rowCount } = await pool.query(
            `WITH owned AS (
               SELECT mint FROM feeos_automations WHERE ${validLease}
                 AND CASE $7
                   WHEN 'claim' THEN state = 'active' AND credit_lamports < minimum_claim_lamports
                   WHEN 'payout' THEN state = 'active' AND credit_lamports >= $8::bigint AND leg_carry = $9::jsonb
                   WHEN 'leg' THEN state = 'active' AND leg_carry = $9::jsonb
                   WHEN 'refund' THEN state = 'cancelled' AND refunded_at IS NULL
                   ELSE false END
               FOR UPDATE
             )
             INSERT INTO feeos_automation_attempts (mint, signature, wire, last_valid_block_height, operation)
             SELECT mint, $3, $4, $5, $6 FROM owned`,
            [mint, lease, attempt.signature, attempt.wire, attempt.lastValidBlockHeight, JSON.stringify(operation),
              operation.phase, operation.allocatedLamports ?? "0", JSON.stringify(operation.priorCarry ?? {})],
          );
          requireOne(rowCount);
        },
        async note(lease, signature, message) {
          const { rowCount } = await pool.query(
            `UPDATE feeos_automations SET note = $4 WHERE ${validLease}
             AND EXISTS (SELECT 1 FROM feeos_automation_attempts t
                         WHERE t.mint = $1 AND t.signature = $3 AND t.state = 'pending')`,
            [mint, lease, signature, message],
          );
          requireOne(rowCount);
        },
        // Finalized attempts apply their effect. Expired attempts never landed, so they are simply
        // retried. Failed attempts back off and block only after repeated consecutive failures.
        async settle(lease, signature, settlement) {
          const amount = settlement.state === "finalized" ? settlement.effect.lamports : null;
          if (amount !== null && (!/^\d+$/.test(amount) || BigInt(amount) <= 0n))
            throw new Error("Invalid finalized automation credit");
          const { rowCount } = await pool.query(
            `WITH owned AS (
               SELECT mint FROM feeos_automations WHERE ${validLease} FOR UPDATE
             ), settled AS (
               UPDATE feeos_automation_attempts t SET state = $4, effect_lamports = $5, settled_at = clock_timestamp()
               FROM owned WHERE t.mint = owned.mint AND t.signature = $3 AND t.state = 'pending'
               RETURNING t.mint, t.operation->>'phase' AS phase, t.operation->'nextCarry' AS "nextCarry"
             )
             UPDATE feeos_automations a SET
               consecutive_failures = CASE $4 WHEN 'failed' THEN a.consecutive_failures + 1
                 WHEN 'finalized' THEN 0 ELSE a.consecutive_failures END,
               state = CASE WHEN $4 = 'failed' AND a.state = 'active' AND a.consecutive_failures + 1 >= $6
                 THEN 'blocked' ELSE a.state END,
               note = CASE
                 WHEN $4 = 'finalized' THEN NULL
                 WHEN $4 = 'expired' THEN 'A transaction expired without landing. It will be rebuilt.'
                 WHEN a.state = 'active' AND a.consecutive_failures + 1 >= $6
                   THEN 'Repeated transaction failures. Operator review required.'
                 ELSE 'A transaction failed on chain. Retrying with backoff.' END,
               credit_lamports = CASE WHEN $4 <> 'finalized' THEN a.credit_lamports
                 WHEN settled.phase = 'claim' THEN a.credit_lamports + $5::bigint
                 WHEN settled.phase = 'payout' THEN a.credit_lamports - $5::bigint
                 ELSE a.credit_lamports END,
               leg_carry = CASE WHEN $4 = 'finalized' AND settled.phase IN ('payout', 'leg')
                 THEN COALESCE(settled."nextCarry", '{}'::jsonb) ELSE a.leg_carry END,
               last_payout_at = CASE WHEN $4 = 'finalized' AND settled.phase = 'payout'
                 THEN clock_timestamp() ELSE a.last_payout_at END,
               refunded_at = CASE WHEN $4 = 'finalized' AND settled.phase = 'refund'
                 THEN clock_timestamp() ELSE a.refunded_at END
             FROM settled WHERE a.mint = settled.mint`,
            [mint, lease, signature, settlement.state, amount, MAX_CONSECUTIVE_FAILURES],
          );
          requireOne(rowCount);
        },
      };
    },
  };
}

export type AutomationStore = ReturnType<typeof automationStore>;
