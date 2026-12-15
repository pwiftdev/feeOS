import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { readUnsignedPayout, verifySignedPayout } from "../payouts/receipt.ts";

interface PayoutKey {
  mint: string;
  payoutId: string;
}

interface AttemptKey extends PayoutKey {
  attemptId: string;
}

export interface PayoutPreparation extends PayoutKey {
  unsignedTransactionBase64: string;
  lastValidBlockHeight: number;
  minContextSlot: number;
}

export interface PayoutAttempt extends PayoutPreparation {
  id: string;
  status: "prepared" | "signed" | "failed" | "expired" | "finalized";
  signature: string | null;
  signedTransactionBase64: string | null;
  lastNote: string | null;
}

export interface SignedPayoutInput extends AttemptKey {
  signedTransactionBase64: string;
}

type AttemptRow = Omit<
  PayoutAttempt,
  "lastValidBlockHeight" | "minContextSlot"
> & {
  lastValidBlockHeight: string;
  minContextSlot: string;
};

const fields = `a.id, p.mint, a.payout_id AS "payoutId",
  CASE WHEN p.settled_signature = a.signature THEN 'finalized' ELSE a.status END AS status,
  a.unsigned_transaction_base64 AS "unsignedTransactionBase64",
  a.last_valid_block_height AS "lastValidBlockHeight", a.min_context_slot AS "minContextSlot",
  a.signed_transaction_base64 AS "signedTransactionBase64", a.signature, a.last_note AS "lastNote"`;

const join =
  "feeos_payout_attempts a JOIN feeos_payouts p ON p.id = a.payout_id";
const scoped = "p.mint = $1 AND p.id = $2";

function fromAttempt(row: AttemptRow | undefined) {
  if (!row) return null;
  return {
    ...row,
    lastValidBlockHeight: Number(row.lastValidBlockHeight),
    minContextSlot: Number(row.minContextSlot),
  } satisfies PayoutAttempt;
}

export class PostgresPayoutAttempts {
  readonly #pool: Pool;

  constructor(pool: Pool) {
    this.#pool = pool;
  }

  async get(mint: string, payoutId: string, attemptId?: string) {
    const { rows } = await this.#pool.query<AttemptRow>(
      `SELECT ${fields} FROM ${join} WHERE ${scoped}
       ${attemptId === undefined ? "ORDER BY a.sequence DESC LIMIT 1" : "AND a.id = $3"}`,
      attemptId === undefined ? [mint, payoutId] : [mint, payoutId, attemptId],
    );
    return fromAttempt(rows[0]);
  }

  async listSigned(afterSequence: string | null, limit: number) {
    if (
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100 ||
      (afterSequence !== null &&
        (!/^(?:0|[1-9][0-9]{0,18})$/.test(afterSequence) ||
          BigInt(afterSequence) > 9_223_372_036_854_775_807n))
    )
      throw new Error("Invalid payout queue pagination");
    const { rows } = await this.#pool.query<{
      mint: string;
      payoutId: string;
      sequence: string;
    }>(
      `SELECT p.mint, a.payout_id AS "payoutId", a.sequence
         FROM ${join} WHERE p.settled_at IS NULL AND a.status = 'signed'
           AND a.sequence > COALESCE($1::bigint, 0)
         ORDER BY a.sequence LIMIT $2`,
      [afterSequence, limit],
    );
    return rows;
  }

  async prepare(input: PayoutPreparation): Promise<PayoutAttempt> {
    const {
      mint,
      payoutId,
      unsignedTransactionBase64,
      lastValidBlockHeight,
      minContextSlot,
    } = input;
    if (
      !Number.isSafeInteger(lastValidBlockHeight) ||
      lastValidBlockHeight < 1 ||
      !Number.isSafeInteger(minContextSlot) ||
      minContextSlot < 0
    )
      throw new Error("Payout preparation has invalid chain context");
    readUnsignedPayout(unsignedTransactionBase64);

    const { rows } = await this.#pool.query<{ id: string }>(
      `WITH open_payout AS MATERIALIZED (
         SELECT p.id FROM feeos_payouts p
           WHERE ${scoped} AND p.settled_at IS NULL AND p.verified_slot <= $6
           FOR UPDATE
       )
       INSERT INTO feeos_payout_attempts (id, payout_id, unsigned_transaction_base64, last_valid_block_height, min_context_slot)
         SELECT $3, id, $4, $5, $6 FROM open_payout
         ON CONFLICT (payout_id) WHERE status IN ('prepared', 'signed') DO NOTHING RETURNING id`,
      [
        mint,
        payoutId,
        randomUUID(),
        unsignedTransactionBase64,
        lastValidBlockHeight,
        minContextSlot,
      ],
    );
    const attempt = await this.get(mint, payoutId, rows[0]?.id);
    if (
      attempt?.status === "prepared" ||
      attempt?.status === "signed" ||
      attempt?.status === "finalized"
    )
      return attempt;
    throw new Error(
      "Payout preparation requires an open reservation and current chain context",
    );
  }

  async registerSigned(input: SignedPayoutInput): Promise<PayoutAttempt> {
    const { mint, payoutId, attemptId, signedTransactionBase64 } = input;
    const current = await this.get(mint, payoutId, attemptId);
    if (!current) throw new Error("Payout attempt not found");
    if (current.signedTransactionBase64 === signedTransactionBase64)
      return current;
    if (current.status !== "prepared")
      throw new Error("Payout attempt is no longer available for signing");

    const signature = verifySignedPayout(
      current.unsignedTransactionBase64,
      signedTransactionBase64,
    );
    await this.#pool.query(
      `UPDATE feeos_payout_attempts a SET status = 'signed', signed_transaction_base64 = $4,
         signature = $5, updated_at = statement_timestamp()
       FROM feeos_payouts p WHERE ${scoped} AND a.payout_id = p.id AND a.id = $3
         AND a.status = 'prepared' AND p.settled_at IS NULL`,
      [mint, payoutId, attemptId, signedTransactionBase64, signature],
    );
    const stored = await this.get(mint, payoutId, attemptId);
    if (stored?.signedTransactionBase64 !== signedTransactionBase64)
      throw new Error("Payout attempt changed before its signature was stored");
    return stored;
  }

  async finish(
    input: AttemptKey & { status: "failed" | "expired"; signature: string },
  ) {
    const { mint, payoutId, attemptId, status, signature } = input;
    await this.#pool.query(
      `UPDATE feeos_payout_attempts a SET status = $4, last_note = NULL,
         updated_at = statement_timestamp()
       FROM feeos_payouts p WHERE ${scoped} AND a.payout_id = p.id AND a.id = $3
         AND a.status = 'signed' AND a.signature = $5 AND p.settled_at IS NULL`,
      [mint, payoutId, attemptId, status, signature],
    );
  }

  async note(input: AttemptKey & { signature: string; note: string }) {
    const { mint, payoutId, attemptId, signature, note } = input;
    await this.#pool.query(
      `UPDATE feeos_payout_attempts a SET last_note = $4, updated_at = statement_timestamp()
       FROM feeos_payouts p WHERE ${scoped} AND a.payout_id = p.id AND a.id = $3
         AND a.status = 'signed' AND a.signature = $5 AND p.settled_at IS NULL
         AND last_note IS DISTINCT FROM $4`,
      [mint, payoutId, attemptId, note, signature],
    );
  }
}
