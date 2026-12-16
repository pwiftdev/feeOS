import { randomUUID } from "node:crypto";
import {
  PublicKey,
  VersionedTransaction,
  type Connection,
  type SignatureStatus,
} from "@solana/web3.js";
import bs58 from "bs58";
import type { Pool } from "pg";
import { ApiError } from "../api/http.ts";
import { verifyEd25519Signature } from "../solana/signatures.ts";
import { sameAfterWalletAdjustments } from "../solana/wallet-adjustments.ts";
import {
  BATCHES_PER_PROMPT,
  estimateAirdrop,
  parseAirdropInput,
  prepareAirdropBatches,
  splitBatches,
  type AirdropQuote,
} from "./plan.ts";

interface Open {
  state: "open";
}

interface Prepared {
  state: "prepared";
  message: string;
  transaction: string;
  blockhash: string;
  lastValidBlockHeight: number;
}

interface Signed {
  state: "signed";
  transaction: string;
  signature: string;
  blockhash: string;
  lastValidBlockHeight: number;
}

interface Finalized {
  state: "finalized";
  signature: string;
}

type Batch = Open | Prepared | Signed | Finalized;

interface Receipt {
  index: number;
  signature: string;
  /** finalized: landed and succeeded; failed: landed with an error; dropped: expired unseen. */
  status: "finalized" | "failed" | "dropped";
  blockhash: string;
}

interface Row {
  id: string;
  wallet: string;
  quote: AirdropQuote;
  status: "active" | "completed" | "stopped";
  batches: Batch[];
  receipts: Receipt[];
  version: number;
}

type Live = Map<number, SignatureStatus["confirmationStatus"] | null>;

const OPEN: Open = { state: "open" };
const STATUS_QUERY_SIZE = 256;

function view(row: Row, live: Live = new Map()) {
  return {
    id: row.id,
    quote: row.quote,
    status: row.status,
    batches: row.batches.map((batch, index) => ({
      index,
      recipients: row.quote.batches[index].recipients.length,
      state:
        batch.state === "finalized"
          ? ("finalized" as const)
          : batch.state === "signed"
            ? live.get(index) === "confirmed"
              ? ("confirmed" as const)
              : ("pending" as const)
            : ("ready" as const),
      signature:
        batch.state === "signed" || batch.state === "finalized"
          ? batch.signature
          : null,
    })),
    receipts: row.receipts.map(({ index, signature, status }) => ({
      index,
      signature,
      status,
    })),
  };
}

export function verifySignedBatch(
  wallet: string,
  value: unknown,
  prepared: Prepared,
): Signed {
  if (typeof value !== "string" || value.length > 1700)
    throw new ApiError(400, "invalid_transaction");
  let transaction: VersionedTransaction;
  try {
    transaction = VersionedTransaction.deserialize(
      Buffer.from(value, "base64"),
    );
  } catch {
    throw new ApiError(400, "invalid_transaction");
  }
  const bytes = transaction.message.serialize();
  // The wallet adds its signature and may add its own guard or fee instructions; every
  // instruction feeOS prepared must be unchanged.
  if (
    !sameAfterWalletAdjustments(Buffer.from(prepared.message, "base64"), bytes) ||
    transaction.signatures.length !== 1
  )
    throw new ApiError(400, "transaction_mismatch");
  const signature = bs58.encode(transaction.signatures[0]);
  if (!verifyEd25519Signature(new PublicKey(wallet), signature, bytes))
    throw new ApiError(400, "transaction_unsigned");
  return {
    state: "signed",
    signature,
    blockhash: transaction.message.recentBlockhash,
    transaction: Buffer.from(transaction.serialize()).toString("base64"),
    lastValidBlockHeight: prepared.lastValidBlockHeight,
  };
}

export function createAirdropService(pool: Pool, connection: Connection) {
  async function get(wallet: string, id: string) {
    const { rows } = await pool.query<Row>(
      "SELECT * FROM feeos_airdrops WHERE wallet = $1 AND id = $2",
      [wallet, id],
    );
    if (!rows[0]) throw new ApiError(404, "airdrop_not_found");
    return rows[0];
  }

  /**
   * Compare-and-set on individual batches: the update applies only if every batch in
   * `expected` still holds exactly that state, so writes to different batches never
   * conflict and a batch can never move from a state somebody else already changed.
   */
  async function write(
    row: Row,
    changes: Map<number, Batch>,
    receipts: Receipt[] = [],
    stop = false,
  ) {
    const expected: Record<number, Batch> = {};
    const next: Record<number, Batch> = {};
    for (const [index, batch] of changes) {
      expected[index] = row.batches[index];
      next[index] = batch;
    }
    const { rows } = await pool.query<Row>(
      `UPDATE feeos_airdrops a
          SET batches = (
                SELECT jsonb_agg(COALESCE($3::jsonb -> (t.n - 1)::text, t.b) ORDER BY t.n)
                  FROM jsonb_array_elements(a.batches) WITH ORDINALITY AS t(b, n)),
              receipts = a.receipts || $4::jsonb,
              status = CASE
                WHEN NOT EXISTS (
                  SELECT 1 FROM jsonb_array_elements(a.batches) WITH ORDINALITY AS t(b, n)
                   WHERE COALESCE($3::jsonb -> (t.n - 1)::text, t.b) ->> 'state' <> 'finalized')
                  THEN 'completed'
                WHEN $5::boolean THEN 'stopped'
                ELSE 'active' END,
              version = a.version + 1
        WHERE a.id = $1 AND a.status = 'active'
          AND NOT EXISTS (
            SELECT 1 FROM jsonb_each($2::jsonb) AS e
             WHERE a.batches -> (e.key::int) IS DISTINCT FROM e.value)
        RETURNING a.*`,
      [
        row.id,
        JSON.stringify(expected),
        JSON.stringify(next),
        JSON.stringify(receipts),
        stop,
      ],
    );
    return rows[0] ?? null;
  }

  /**
   * Resolves every signed batch. A batch reopens only when Solana proves it can never
   * land: it finalized with an error, or the finalized chain is past its blockhash
   * window and the full signature history has no record of it.
   */
  async function observe(row: Row): Promise<{ row: Row; live: Live }> {
    const signed = row.batches.flatMap((batch, index) =>
      batch.state === "signed" ? [{ batch, index }] : [],
    );
    const live: Live = new Map();
    if (!signed.length) return { row, live };
    // Read the finalized height first: anything that could still land must then be visible.
    const height = await connection.getBlockHeight("finalized");
    const statuses: (SignatureStatus | null)[] = [];
    for (const group of splitBatches(signed, STATUS_QUERY_SIZE)) {
      const { value } = await connection.getSignatureStatuses(
        group.map(({ batch }) => batch.signature),
        { searchTransactionHistory: true },
      );
      statuses.push(...group.map((_, i) => value[i] ?? null));
    }
    const changes = new Map<number, Batch>();
    const receipts: Receipt[] = [];
    signed.forEach(({ batch, index }, i) => {
      const status = statuses[i];
      const receipt = (state: Receipt["status"]) =>
        receipts.push({
          index,
          signature: batch.signature,
          blockhash: batch.blockhash,
          status: state,
        });
      if (status?.confirmationStatus === "finalized") {
        if (status.err) {
          receipt("failed");
          changes.set(index, OPEN);
        } else {
          receipt("finalized");
          changes.set(index, { state: "finalized", signature: batch.signature });
        }
      } else if (!status && height > batch.lastValidBlockHeight) {
        receipt("dropped");
        changes.set(index, OPEN);
      } else {
        live.set(index, status?.confirmationStatus ?? null);
      }
    });
    if (!changes.size) return { row, live };
    const updated = await write(row, changes, receipts);
    return { row: updated ?? (await get(row.wallet, row.id)), live };
  }

  async function broadcast(attempt: Signed) {
    try {
      await connection.sendRawTransaction(
        Buffer.from(attempt.transaction, "base64"),
        {
          preflightCommitment: "confirmed",
          maxRetries: 2,
        },
      );
    } catch {
      // The exact signed transaction stays recorded even when the RPC response is lost.
    }
  }

  return {
    quote: (wallet: string, input: Record<string, unknown>) =>
      estimateAirdrop(connection, wallet, parseAirdropInput(input, wallet)),

    async create(wallet: string, input: Record<string, unknown>) {
      const draft = parseAirdropInput(input, wallet);
      const maximum = input.maxLamports;
      if (
        typeof maximum !== "number" ||
        !Number.isSafeInteger(maximum) ||
        maximum < 0
      )
        throw new ApiError(400, "invalid_airdrop_cost");
      const quote = await estimateAirdrop(connection, wallet, draft);
      const cost = quote.transactionFee + quote.accountRent;
      if (cost > maximum) throw new ApiError(409, "airdrop_cost_changed");
      if (cost + quote.reserveLamports > quote.availableLamports)
        throw new ApiError(400, "insufficient_airdrop_sol");
      const { rows } = await pool.query<Row>(
        `INSERT INTO feeos_airdrops (id, wallet, quote, batches) VALUES ($1, $2, $3, $4)
           ON CONFLICT (wallet) WHERE status = 'active' DO NOTHING RETURNING *`,
        [
          randomUUID(),
          wallet,
          JSON.stringify(quote),
          JSON.stringify(quote.batches.map(() => OPEN)),
        ],
      );
      if (!rows[0]) throw new ApiError(409, "airdrop_in_progress");
      return view(rows[0]);
    },

    async latest(wallet: string) {
      const { rows } = await pool.query<Row>(
        "SELECT * FROM feeos_airdrops WHERE wallet = $1 ORDER BY created_at DESC, id DESC LIMIT 1",
        [wallet],
      );
      if (!rows[0]) return null;
      const { row, live } = await observe(rows[0]);
      return view(row, live);
    },

    /**
     * Prepares up to BATCHES_PER_PROMPT unsent batches starting at `from`, all with the
     * current blockhash, for one wallet prompt. Signed and finalized batches are never
     * rebuilt, so no recipient can be paid twice.
     */
    async prepare(wallet: string, id: string, from: number) {
      const { row } = await observe(await get(wallet, id));
      const indexes = row.batches
        .map((batch, index) => ({ batch, index }))
        .filter(
          ({ batch, index }) =>
            index >= from &&
            (batch.state === "open" || batch.state === "prepared"),
        )
        .slice(0, BATCHES_PER_PROMPT)
        .map(({ index }) => index);
      if (row.status !== "active" || !indexes.length)
        throw new ApiError(409, "airdrop_batch_pending");
      const prepared = await prepareAirdropBatches(
        connection,
        wallet,
        row.quote,
        indexes,
      );
      // A batch that already landed with this blockhash would get the same signature.
      if (
        prepared.some(({ index, blockhash }) =>
          row.receipts.some(
            (receipt) =>
              receipt.index === index && receipt.blockhash === blockhash,
          ),
        )
      )
        throw new ApiError(409, "airdrop_blockhash_expired");
      const changes = new Map<number, Batch>(
        prepared.map(({ index, ...batch }) => [
          index,
          { state: "prepared", ...batch },
        ]),
      );
      if (!(await write(row, changes)))
        throw new ApiError(409, "airdrop_batch_pending");
      return {
        transactions: prepared.map(({ index, transaction }) => ({
          index,
          transaction,
        })),
      };
    },

    async submit(
      wallet: string,
      id: string,
      index: number,
      transaction: unknown,
    ) {
      const row = await get(wallet, id);
      const batch = row.batches[index];
      if (row.status !== "active" || batch?.state !== "prepared")
        throw new ApiError(409, "airdrop_batch_pending");
      const signed = verifySignedBatch(wallet, transaction, batch);
      if (
        (await connection.getBlockHeight("confirmed")) >
        signed.lastValidBlockHeight
      )
        throw new ApiError(409, "airdrop_blockhash_expired");
      const { value: simulation } = await connection.simulateTransaction(
        VersionedTransaction.deserialize(
          Buffer.from(signed.transaction, "base64"),
        ),
        { sigVerify: true, commitment: "confirmed" },
      );
      if (simulation.err) throw new ApiError(409, "airdrop_simulation_failed");
      // Journal the exact signed bytes before sending so a crash can only resend them.
      const recorded = await write(row, new Map([[index, signed]]));
      if (!recorded) throw new ApiError(409, "airdrop_batch_pending");
      await broadcast(signed);
      return view(recorded);
    },

    async rebroadcast(wallet: string, id: string) {
      const { row, live } = await observe(await get(wallet, id));
      const height = await connection.getBlockHeight("confirmed");
      for (const [index, batch] of row.batches.entries())
        if (
          batch.state === "signed" &&
          !live.get(index) &&
          height <= batch.lastValidBlockHeight
        )
          await broadcast(batch);
      return view(row, live);
    },

    async stop(wallet: string, id: string) {
      const { row } = await observe(await get(wallet, id));
      if (
        row.status !== "active" ||
        row.batches.some((batch) => batch.state === "signed")
      )
        throw new ApiError(409, "airdrop_batch_pending");
      // Discard unsent prepared batches; every other batch must be unchanged.
      const changes = new Map<number, Batch>(
        row.batches.map((batch, index) => [
          index,
          batch.state === "prepared" ? OPEN : batch,
        ]),
      );
      const stopped = await write(row, changes, [], true);
      if (!stopped) throw new ApiError(409, "airdrop_batch_pending");
      return view(stopped);
    },
  };
}

export type AirdropService = ReturnType<typeof createAirdropService>;
