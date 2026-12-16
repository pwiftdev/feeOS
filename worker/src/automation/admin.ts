import type { Pool, PoolClient } from "pg";
import { automationStore } from "./store.ts";

// Operator actions. Every change is written to feeos_automation_audit in the same transaction.
// Nothing here reads or prints key material.

export type AdminAction = "unblock" | "pause" | "resume" | "retry";

async function audited<T>(pool: Pool, work: (client: PoolClient) => Promise<T>) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

const changes: Record<AdminAction, string> = {
  // Unblocking clears the failure counters so the next failure does not re-block immediately.
  unblock: `state = 'active', consecutive_failures = 0, consecutive_errors = 0, next_check = clock_timestamp(),
            note = 'Unblocked by an operator.' WHERE mint = $1 AND state = 'blocked'`,
  pause: `paused = true, note = 'Paused by an operator.' WHERE mint = $1 AND NOT paused`,
  resume: `paused = false, next_check = clock_timestamp(), note = NULL WHERE mint = $1 AND paused`,
  retry: `consecutive_errors = 0, next_check = clock_timestamp() WHERE mint = $1 AND state IN ('active', 'cancelled')`,
};

export function automationAdmin(pool: Pool) {
  return {
    async list() {
      const { rows } = await pool.query(
        `SELECT a.mint, a.owner_wallet AS owner, a.project_wallet AS "projectWallet", a.state, a.paused,
           a.credit_lamports AS "creditLamports", a.leg_carry AS "legCarry", a.gas_lamports AS "gasLamports",
           a.low_gas AS "lowGas", a.consecutive_failures AS "failures", a.consecutive_errors AS "errors",
           a.next_check AS "nextCheck", a.last_payout_at AS "lastPayoutAt", a.key_version AS "keyVersion",
           (SELECT COUNT(*) FROM feeos_automation_scan_queue q WHERE q.mint = a.mint)::integer AS "scanBacklog",
           (SELECT t.signature FROM feeos_automation_attempts t WHERE t.mint = a.mint AND t.state = 'pending') AS "pendingSignature",
           a.note
         FROM feeos_automations a ORDER BY a.state, a.mint`,
      );
      const control = await pool.query(
        "SELECT sending_enabled AS \"sendingEnabled\", reason, updated_at AS \"updatedAt\" FROM feeos_automation_control WHERE id",
      );
      return { control: control.rows[0] ?? { sendingEnabled: false }, deployments: rows };
    },
    async apply(action: AdminAction, mint: string, actor: string, reason?: string) {
      return audited(pool, async (client) => {
        const { rowCount } = await client.query(`UPDATE feeos_automations SET ${changes[action]}`, [mint]);
        if (rowCount !== 1) return false;
        await client.query(
          "INSERT INTO feeos_automation_audit (mint, actor, action, detail) VALUES ($1, $2, $3, $4)",
          [mint, actor, action, JSON.stringify({ reason: reason ?? null })],
        );
        return true;
      });
    },
    async killSwitch(sendingEnabled: boolean, actor: string, reason?: string) {
      return audited(pool, async (client) => {
        await client.query(
          `INSERT INTO feeos_automation_control (id, sending_enabled, reason, updated_at)
           VALUES (true, $1, $2, clock_timestamp())
           ON CONFLICT (id) DO UPDATE SET sending_enabled = EXCLUDED.sending_enabled,
             reason = EXCLUDED.reason, updated_at = EXCLUDED.updated_at`,
          [sendingEnabled, reason ?? null],
        );
        await client.query(
          "INSERT INTO feeos_automation_audit (mint, actor, action, detail) VALUES (NULL, $1, $2, $3)",
          [actor, sendingEnabled ? "sending_on" : "sending_off", JSON.stringify({ reason: reason ?? null })],
        );
        return true;
      });
    },
    archive(mint: string, actor: string) {
      return automationStore(pool).archiveRefunded(mint, actor);
    },
    async audit(mint?: string, limit = 50) {
      const { rows } = await pool.query(
        `SELECT id, mint, actor, action, detail, created_at AS "createdAt" FROM feeos_automation_audit
         WHERE $1::text IS NULL OR mint = $1 ORDER BY id DESC LIMIT $2`,
        [mint ?? null, limit],
      );
      return rows;
    },
  };
}
