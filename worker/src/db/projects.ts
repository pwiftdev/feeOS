import type { Pool } from "pg";

export interface ProjectApplicationInput {
  mint: string;
  ownerWallet: string;
  quoteMint: string;
  quoteTokenProgram: string;
  quoteDecimals: number;
  observedSlot: number;
}

export interface Project extends ProjectApplicationInput {
  status: "pending" | "approved" | "rejected";
  createdAt: Date;
  updatedAt: Date;
  reviewedAt: Date | null;
}

type ProjectRow = Omit<Project, "observedSlot"> & { observedSlot: string };

export type ApplicationResult =
  | { status: "created" | "existing"; project: Project }
  | { status: "mint_taken" };

export interface ReviewInput {
  mint: string;
  decision: "approved" | "rejected";
  observedSlot?: number;
}

export interface WorkflowDraft {
  mint: string;
  version: number;
  graph: object;
  compiledPlan: object;
  compiledHash: string;
  updatedAt: Date;
}

export interface SaveDraftInput {
  mint: string;
  ownerWallet: string;
  expectedVersion: number;
  graph: object;
  compiledPlan: object;
  compiledHash: string;
}

export type SaveDraftResult =
  | { status: "saved"; draft: WorkflowDraft }
  | { status: "version_conflict"; currentVersion: number }
  | { status: "not_found" | "project_not_approved" };

const projectListLimit = 100;

const projectColumns = `mint, owner_wallet AS "ownerWallet", quote_mint AS "quoteMint",
  quote_token_program AS "quoteTokenProgram", quote_decimals AS "quoteDecimals",
  observed_slot AS "observedSlot", status, created_at AS "createdAt",
  updated_at AS "updatedAt", reviewed_at AS "reviewedAt"`;
const draftColumns = `d.mint, d.version, d.graph, d.compiled_plan AS "compiledPlan",
  d.compiled_hash AS "compiledHash", d.updated_at AS "updatedAt"`;

function fromRow(row: ProjectRow): Project {
  return { ...row, observedSlot: Number(row.observedSlot) };
}

export class PostgresProjectStore {
  readonly #pool: Pool;

  constructor(pool: Pool) {
    this.#pool = pool;
  }

  async submitApplication(
    input: ProjectApplicationInput,
  ): Promise<ApplicationResult> {
    const { rows } = await this.#pool.query<ProjectRow>(
      `INSERT INTO feeos_projects
         (mint, owner_wallet, quote_mint, quote_token_program, quote_decimals, observed_slot)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (mint) DO NOTHING RETURNING ${projectColumns}`,
      [
        input.mint,
        input.ownerWallet,
        input.quoteMint,
        input.quoteTokenProgram,
        input.quoteDecimals,
        input.observedSlot,
      ],
    );
    if (rows[0]) return { status: "created", project: fromRow(rows[0]) };
    const existing = await this.getOwnedProject(input.mint, input.ownerWallet);
    return existing
      ? { status: "existing", project: existing }
      : { status: "mint_taken" };
  }

  async listOwnedProjects(ownerWallet: string): Promise<Project[]> {
    const { rows } = await this.#pool.query<ProjectRow>(
      `SELECT ${projectColumns} FROM feeos_projects
         WHERE owner_wallet = $1 ORDER BY created_at DESC, mint LIMIT $2`,
      [ownerWallet, projectListLimit],
    );
    return rows.map(fromRow);
  }

  async getOwnedProject(
    mint: string,
    ownerWallet: string,
  ): Promise<Project | null> {
    const { rows } = await this.#pool.query<ProjectRow>(
      `SELECT ${projectColumns} FROM feeos_projects WHERE mint = $1 AND owner_wallet = $2`,
      [mint, ownerWallet],
    );
    return rows[0] ? fromRow(rows[0]) : null;
  }

  async getProjectForReview(mint: string): Promise<Project | null> {
    const { rows } = await this.#pool.query<ProjectRow>(
      `SELECT ${projectColumns} FROM feeos_projects WHERE mint = $1`,
      [mint],
    );
    return rows[0] ? fromRow(rows[0]) : null;
  }

  async listPendingProjects(): Promise<Project[]> {
    const { rows } = await this.#pool.query<ProjectRow>(
      `SELECT ${projectColumns} FROM feeos_projects
         WHERE status = 'pending' ORDER BY created_at, mint LIMIT $1`,
      [projectListLimit],
    );
    return rows.map(fromRow);
  }

  async reviewProject({
    mint,
    decision,
    observedSlot,
  }: ReviewInput): Promise<Project | null> {
    const { rows } = await this.#pool.query<ProjectRow>(
      `UPDATE feeos_projects SET status = $2, reviewed_at = statement_timestamp(),
         updated_at = statement_timestamp(),
         observed_slot = CASE WHEN $2 = 'approved' THEN $3::bigint ELSE observed_slot END
         WHERE mint = $1 AND status = 'pending'
           AND ($2 = 'rejected' OR ($2 = 'approved' AND $3 >= observed_slot))
         RETURNING ${projectColumns}`,
      [mint, decision, observedSlot ?? null],
    );
    return rows[0] ? fromRow(rows[0]) : null;
  }

  async getDraft(
    mint: string,
    ownerWallet: string,
  ): Promise<WorkflowDraft | null> {
    const { rows } = await this.#pool.query<WorkflowDraft>(
      `SELECT ${draftColumns} FROM feeos_workflow_drafts d
         JOIN feeos_projects p ON p.mint = d.mint
         WHERE d.mint = $1 AND p.owner_wallet = $2 AND p.status = 'approved'`,
      [mint, ownerWallet],
    );
    return rows[0] ?? null;
  }

  async saveDraft(input: SaveDraftInput): Promise<SaveDraftResult> {
    const {
      mint,
      ownerWallet,
      expectedVersion,
      graph,
      compiledPlan,
      compiledHash,
    } = input;
    if (
      !Number.isInteger(expectedVersion) ||
      expectedVersion < 0 ||
      expectedVersion >= 2_147_483_647
    ) {
      throw new RangeError("Invalid draft version");
    }
    const values = [mint, ownerWallet, graph, compiledPlan, compiledHash];
    const { rows } =
      expectedVersion === 0
        ? await this.#pool.query<WorkflowDraft>(
            `INSERT INTO feeos_workflow_drafts AS d (mint, version, graph, compiled_plan, compiled_hash)
             SELECT p.mint, 1, $3, $4, $5 FROM feeos_projects p
             WHERE p.mint = $1 AND p.owner_wallet = $2 AND p.status = 'approved'
             ON CONFLICT (mint) DO NOTHING RETURNING ${draftColumns}`,
            values,
          )
        : await this.#pool.query<WorkflowDraft>(
            `UPDATE feeos_workflow_drafts d SET version = d.version + 1, graph = $3,
             compiled_plan = $4, compiled_hash = $5, updated_at = statement_timestamp()
             FROM feeos_projects p WHERE d.mint = p.mint AND p.mint = $1
               AND p.owner_wallet = $2 AND p.status = 'approved' AND d.version = $6
             RETURNING ${draftColumns}`,
            [...values, expectedVersion],
          );
    if (rows[0]) return { status: "saved", draft: rows[0] };
    const { rows: states } = await this.#pool.query<{
      status: Project["status"];
      version: number | null;
    }>(
      `SELECT p.status, d.version FROM feeos_projects p
         LEFT JOIN feeos_workflow_drafts d ON p.mint = d.mint
         WHERE p.mint = $1 AND p.owner_wallet = $2`,
      [mint, ownerWallet],
    );
    const state = states[0];
    if (!state) return { status: "not_found" };
    if (state.status !== "approved") return { status: "project_not_approved" };
    return { status: "version_conflict", currentVersion: state.version ?? 0 };
  }
}
