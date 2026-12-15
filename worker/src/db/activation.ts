import type { Pool } from "pg";
import type { CompiledWorkflow } from "../workflows/index.ts";

interface RevenueWallet {
  revenueWallet: string;
}

export interface Activation extends RevenueWallet {
  mint: string;
  draftVersion: number;
  compiledHash: string;
  compiledPlan: CompiledWorkflow;
  verifiedSlot: number;
  activatedAt: Date;
}

type ActivationRow = Omit<Activation, "verifiedSlot"> & {
  verifiedSlot: string;
};

const activationColumns = `a.mint, a.revenue_wallet AS "revenueWallet",
  a.draft_version AS "draftVersion", a.compiled_hash AS "compiledHash",
  a.compiled_plan AS "compiledPlan", a.verified_slot AS "verifiedSlot",
  a.activated_at AS "activatedAt"`;

function fromRow(row: ActivationRow | undefined): Activation | null {
  return row ? { ...row, verifiedSlot: Number(row.verifiedSlot) } : null;
}

export class PostgresActivationStore {
  readonly #pool: Pool;

  constructor(pool: Pool) {
    this.#pool = pool;
  }

  async getWallet(
    mint: string,
    ownerWallet: string,
  ): Promise<RevenueWallet | null> {
    const { rows } = await this.#pool.query<RevenueWallet>(
      `SELECT w.revenue_wallet AS "revenueWallet" FROM feeos_revenue_wallets w
       JOIN feeos_projects p ON p.mint = w.mint
       WHERE w.mint = $1 AND p.owner_wallet = $2 AND p.status = 'approved'`,
      [mint, ownerWallet],
    );
    return rows[0] ?? null;
  }

  async registerWallet(
    mint: string,
    ownerWallet: string,
    revenueWallet: string,
    proof: string,
  ) {
    const { rowCount } = await this.#pool.query(
      `INSERT INTO feeos_revenue_wallets (mint, revenue_wallet, recovery_proof)
       SELECT mint, $3, $4 FROM feeos_projects
       WHERE mint = $1 AND owner_wallet = $2 AND status = 'approved'
         AND $3 NOT IN (mint, owner_wallet, quote_mint)
       ON CONFLICT DO NOTHING`,
      [mint, ownerWallet, revenueWallet, proof],
    );
    if (rowCount === 1) return "registered";
    const current = await this.getWallet(mint, ownerWallet);
    return current?.revenueWallet === revenueWallet ? "existing" : "conflict";
  }

  async getActivation(
    mint: string,
    ownerWallet: string,
  ): Promise<Activation | null> {
    const { rows } = await this.#pool.query<ActivationRow>(
      `SELECT ${activationColumns} FROM feeos_project_activations a
       JOIN feeos_projects p ON p.mint = a.mint
       WHERE a.mint = $1 AND p.owner_wallet = $2 AND p.status = 'approved'`,
      [mint, ownerWallet],
    );
    return fromRow(rows[0]);
  }

  async activate(
    input: Omit<Activation, "activatedAt" | "compiledPlan"> & {
      ownerWallet: string;
    },
  ) {
    const {
      mint,
      ownerWallet,
      revenueWallet,
      draftVersion,
      compiledHash,
      verifiedSlot,
    } = input;
    const { rows } = await this.#pool.query<ActivationRow>(
      `INSERT INTO feeos_project_activations AS a
        (mint, revenue_wallet, draft_version, compiled_hash, compiled_plan, verified_slot)
       SELECT d.mint, w.revenue_wallet, d.version, d.compiled_hash, d.compiled_plan, $6
       FROM feeos_workflow_drafts d
       JOIN feeos_projects p ON p.mint = d.mint
       JOIN feeos_revenue_wallets w ON w.mint = d.mint
       WHERE d.mint = $1 AND p.owner_wallet = $2 AND p.status = 'approved'
         AND w.revenue_wallet = $3 AND d.version = $4 AND d.compiled_hash = $5
         AND p.observed_slot <= $6
       FOR UPDATE OF d
       ON CONFLICT (mint) DO NOTHING RETURNING ${activationColumns}`,
      [
        mint,
        ownerWallet,
        revenueWallet,
        draftVersion,
        compiledHash,
        verifiedSlot,
      ],
    );
    return fromRow(rows[0]);
  }
}
