import bs58 from "bs58";
import type { Pool, PoolClient } from "pg";
import { parseQuoteAmount, type CompiledWorkflow } from "../workflows/index.ts";

type LedgerErrorCode =
  | "project_not_active"
  | "ledger_invalid_amount"
  | "ledger_invalid_signature"
  | "ledger_invalid_slot"
  | "ledger_invalid_payout"
  | "credit_context_mismatch"
  | "credit_conflict"
  | "payout_not_found"
  | "payout_conflict";

export class LedgerError extends Error {
  readonly code: LedgerErrorCode;

  constructor(code: LedgerErrorCode) {
    super(code);
    this.code = code;
  }
}

export interface FinalizedFeeCredit {
  mint: string;
  signature: string;
  slot: number;
  quoteMint: string;
  quoteTokenProgram: string;
  revenueWallet: string;
  amountBaseUnits: string;
}

export interface ReservePayoutInput {
  mint: string;
  requestId: string;
  minimumBaseUnits: string;
  maximumBaseUnits: string;
}

export interface FinalizedPayout {
  mint: string;
  payoutId: string;
  signature: string;
  slot: number;
}

export interface PayoutReservation {
  id: string;
  mint: string;
  amountBaseUnits: string;
  minimumBaseUnits: string;
  maximumBaseUnits: string;
  revenueWallet: string;
  quoteMint: string;
  quoteTokenProgram: string;
  quoteDecimals: number;
  draftVersion: number;
  compiledPlan: CompiledWorkflow;
  compiledHash: string;
  verifiedSlot: number;
  reservedAt: Date;
  settledSignature: string | null;
  settledSlot: number | null;
  settledAt: Date | null;
}

type PayoutRow = Omit<PayoutReservation, "verifiedSlot" | "settledSlot"> & {
  verifiedSlot: string;
  settledSlot: string | null;
};

interface LedgerAccount {
  creditedBaseUnits: string;
  settledBaseUnits: string;
  reservedBaseUnits: string;
  availableBaseUnits: string;
}

interface ActiveLedgerAccount extends LedgerAccount {
  verifiedSlot: string;
  revenueWallet: string;
  quoteMint: string;
  quoteTokenProgram: string;
}

export type ReservePayoutResult =
  | {
      status: "reserved" | "existing" | "payout_pending";
      payout: PayoutReservation;
    }
  | { status: "below_minimum"; availableBaseUnits: string };

const balanceColumns = `
  COALESCE(l.credited_base_units, 0)::text AS "creditedBaseUnits",
  COALESCE(l.settled_base_units, 0)::text AS "settledBaseUnits",
  COALESCE(l.reserved_base_units, 0)::text AS "reservedBaseUnits",
  COALESCE(l.credited_base_units - l.settled_base_units - l.reserved_base_units, 0)::text AS "availableBaseUnits"`;

const payoutColumns = `id, mint, amount_base_units::text AS "amountBaseUnits",
  minimum_base_units::text AS "minimumBaseUnits", maximum_base_units::text AS "maximumBaseUnits",
  revenue_wallet AS "revenueWallet", quote_mint AS "quoteMint",
  quote_token_program AS "quoteTokenProgram", quote_decimals AS "quoteDecimals",
  draft_version AS "draftVersion", compiled_plan AS "compiledPlan", compiled_hash AS "compiledHash",
  verified_slot AS "verifiedSlot", reserved_at AS "reservedAt",
  settled_signature AS "settledSignature", settled_slot AS "settledSlot", settled_at AS "settledAt"`;

function fromPayout(row: PayoutRow): PayoutReservation {
  return {
    ...row,
    verifiedSlot: Number(row.verifiedSlot),
    settledSlot: row.settledSlot === null ? null : Number(row.settledSlot),
  };
}

function amount(value: string) {
  try {
    const units = parseQuoteAmount(value, 0);
    if (units > 0n) return units;
  } catch {
    throw new LedgerError("ledger_invalid_amount");
  }
  throw new LedgerError("ledger_invalid_amount");
}

function signature(value: string, slot: number) {
  if (!Number.isSafeInteger(slot) || slot < 0)
    throw new LedgerError("ledger_invalid_slot");
  const encoded =
    typeof value === "string" && /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(value);
  const bytes = encoded ? bs58.decode(value) : null;
  if (!bytes || bytes.length !== 64 || !bytes.some(Boolean))
    throw new LedgerError("ledger_invalid_signature");
}

function payoutId(value: string) {
  if (
    typeof value !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(
      value,
    )
  )
    throw new LedgerError("ledger_invalid_payout");
}

async function transaction<T>(
  pool: Pool,
  run: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query("BEGIN");
    const result = await run(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    client.release(discard);
  }
}

async function lockAccount(client: PoolClient, mint: string) {
  await client.query(
    `INSERT INTO feeos_ledger_accounts (mint)
       SELECT mint FROM feeos_project_activations WHERE mint = $1
       ON CONFLICT (mint) DO NOTHING`,
    [mint],
  );
  const { rows } = await client.query<ActiveLedgerAccount>(
    `SELECT ${balanceColumns}, a.revenue_wallet AS "revenueWallet",
         a.verified_slot AS "verifiedSlot", p.quote_mint AS "quoteMint",
         p.quote_token_program AS "quoteTokenProgram"
       FROM feeos_ledger_accounts l
       JOIN feeos_project_activations a ON a.mint = l.mint
       JOIN feeos_projects p ON p.mint = l.mint
       WHERE l.mint = $1 FOR UPDATE OF l`,
    [mint],
  );
  if (!rows[0]) throw new LedgerError("project_not_active");
  return rows[0];
}

async function unresolvedPayout(client: Pool | PoolClient, mint: string) {
  const { rows } = await client.query<PayoutRow>(
    `SELECT ${payoutColumns} FROM feeos_payouts WHERE mint = $1 AND settled_at IS NULL`,
    [mint],
  );
  return rows[0] ? fromPayout(rows[0]) : null;
}

async function findPayout(client: Pool | PoolClient, id: string) {
  const { rows } = await client.query<PayoutRow>(
    `SELECT ${payoutColumns} FROM feeos_payouts WHERE id = $1`,
    [id],
  );
  return rows[0] ? fromPayout(rows[0]) : null;
}

export class PostgresFeeLedger {
  readonly #pool: Pool;

  constructor(pool: Pool) {
    this.#pool = pool;
  }

  async getBalance(mint: string): Promise<LedgerAccount | null> {
    const { rows } = await this.#pool.query<LedgerAccount>(
      `SELECT ${balanceColumns} FROM feeos_project_activations a
         LEFT JOIN feeos_ledger_accounts l ON l.mint = a.mint WHERE a.mint = $1`,
      [mint],
    );
    return rows[0] ?? null;
  }

  getUnresolvedPayout(mint: string) {
    return unresolvedPayout(this.#pool, mint);
  }

  async getPayout(mint: string, id: string) {
    payoutId(id);
    const payout = await findPayout(this.#pool, id);
    return payout?.mint === mint ? payout : null;
  }

  async recordFinalizedCredit(
    credit: FinalizedFeeCredit,
  ): Promise<"recorded" | "existing"> {
    const { mint, slot, amountBaseUnits } = credit;
    amount(amountBaseUnits);
    signature(credit.signature, slot);
    return transaction(this.#pool, async (client) => {
      const account = await lockAccount(client, mint);
      if (
        account.quoteMint !== credit.quoteMint ||
        account.quoteTokenProgram !== credit.quoteTokenProgram ||
        account.revenueWallet !== credit.revenueWallet ||
        slot < Number(account.verifiedSlot)
      )
        throw new LedgerError("credit_context_mismatch");
      const { rowCount } = await client.query(
        `INSERT INTO feeos_fee_credits (mint, signature, slot, amount_base_units)
           VALUES ($1, $2, $3, $4) ON CONFLICT (mint, signature) DO NOTHING`,
        [mint, credit.signature, slot, amountBaseUnits],
      );
      if (rowCount === 1) {
        await client.query(
          "UPDATE feeos_ledger_accounts SET credited_base_units = credited_base_units + $2 WHERE mint = $1",
          [mint, amountBaseUnits],
        );
        return "recorded";
      }
      const { rows } = await client.query<{ matches: boolean }>(
        `SELECT (slot = $3 AND amount_base_units = $4) AS matches
           FROM feeos_fee_credits WHERE mint = $1 AND signature = $2`,
        [mint, credit.signature, slot, amountBaseUnits],
      );
      if (!rows[0]?.matches) throw new LedgerError("credit_conflict");
      return "existing";
    });
  }

  async reservePayout(input: ReservePayoutInput): Promise<ReservePayoutResult> {
    const { mint, requestId, minimumBaseUnits, maximumBaseUnits } = input;
    payoutId(requestId);
    const minimum = amount(minimumBaseUnits);
    const maximum = amount(maximumBaseUnits);
    if (minimum > maximum) throw new LedgerError("ledger_invalid_amount");
    return transaction(this.#pool, async (client) => {
      const account = await lockAccount(client, mint);
      const payout = await findPayout(client, requestId);
      if (payout) {
        if (
          payout.mint !== mint ||
          payout.minimumBaseUnits !== minimumBaseUnits ||
          payout.maximumBaseUnits !== maximumBaseUnits
        )
          throw new LedgerError("payout_conflict");
        return { status: "existing", payout };
      }
      const existing = await unresolvedPayout(client, mint);
      if (existing) return { status: "payout_pending", payout: existing };
      const available = BigInt(account.availableBaseUnits);
      if (available < minimum)
        return {
          status: "below_minimum",
          availableBaseUnits: account.availableBaseUnits,
        };
      const reserved = (available < maximum ? available : maximum).toString();
      const { rows } = await client.query<PayoutRow>(
        `INSERT INTO feeos_payouts
           (id, mint, amount_base_units, minimum_base_units, maximum_base_units,
            revenue_wallet, quote_mint, quote_token_program, quote_decimals,
            draft_version, compiled_plan, compiled_hash, verified_slot)
           SELECT $1, a.mint, $3, $4, $5, a.revenue_wallet, p.quote_mint,
             p.quote_token_program, p.quote_decimals, a.draft_version,
             a.compiled_plan, a.compiled_hash, a.verified_slot
           FROM feeos_project_activations a JOIN feeos_projects p ON p.mint = a.mint
           WHERE a.mint = $2
           ON CONFLICT (id) DO NOTHING RETURNING ${payoutColumns}`,
        [requestId, mint, reserved, minimumBaseUnits, maximumBaseUnits],
      );
      if (!rows[0]) throw new LedgerError("payout_conflict");
      await client.query(
        "UPDATE feeos_ledger_accounts SET reserved_base_units = $2 WHERE mint = $1",
        [mint, reserved],
      );
      return { status: "reserved", payout: fromPayout(rows[0]) };
    });
  }

  async settleFinalizedPayout(
    input: FinalizedPayout,
  ): Promise<"settled" | "existing"> {
    const { mint, slot } = input;
    payoutId(input.payoutId);
    signature(input.signature, slot);
    return transaction(this.#pool, async (client) => {
      const account = await lockAccount(client, mint);
      const payout = await findPayout(client, input.payoutId);
      if (payout?.mint !== mint) throw new LedgerError("payout_not_found");
      if (payout.settledSignature !== null) {
        if (
          payout.settledSignature === input.signature &&
          payout.settledSlot === slot
        )
          return "existing";
        throw new LedgerError("payout_conflict");
      }
      if (
        slot < payout.verifiedSlot ||
        account.reservedBaseUnits !== payout.amountBaseUnits
      )
        throw new LedgerError("payout_conflict");
      try {
        await client.query(
          `UPDATE feeos_payouts SET settled_signature = $3, settled_slot = $4,
             settled_at = statement_timestamp() WHERE mint = $1 AND id = $2`,
          [mint, input.payoutId, input.signature, slot],
        );
      } catch (error) {
        if (
          error instanceof Error &&
          "constraint" in error &&
          error.constraint === "feeos_payouts_settled_signature_key"
        )
          throw new LedgerError("payout_conflict");
        throw error;
      }
      await client.query(
        `UPDATE feeos_ledger_accounts SET reserved_base_units = 0,
           settled_base_units = settled_base_units + $2 WHERE mint = $1`,
        [mint, payout.amountBaseUnits],
      );
      return "settled";
    });
  }
}
