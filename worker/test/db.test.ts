import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { readdir } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { Keypair } from "@solana/web3.js";
import type { AuthChallenge, AuthSession } from "../src/auth/service.ts";
import { PostgresAuthStore } from "../src/db/auth.ts";
import { runMigrations } from "../src/db/migrate.ts";
import {
  PostgresProjectStore,
  type ProjectApplicationInput,
  type SaveDraftInput,
} from "../src/db/projects.ts";

import { isolatedDatabase, skipDatabase as skip } from "./support/database.ts";

const key = () => Keypair.generate().publicKey.toBase58();
const tokenHash = () =>
  createHash("sha256").update(randomBytes(32)).digest("hex");
const now = new Date();
const later = new Date(now.getTime() + 60_000);

function challenge(wallet: string, expiresAt = later): AuthChallenge {
  return {
    id: randomUUID(),
    wallet,
    nonce: randomBytes(16).toString("hex"),
    issuedAt: new Date(now.getTime() - 60_000),
    expiresAt,
  };
}

function session(wallet: string): AuthSession {
  return { tokenHash: tokenHash(), wallet, expiresAt: later };
}

function application(
  input: Partial<ProjectApplicationInput> = {},
): ProjectApplicationInput {
  return {
    mint: key(),
    ownerWallet: key(),
    quoteMint: "So11111111111111111111111111111111111111112",
    quoteTokenProgram: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
    quoteDecimals: 9,
    observedSlot: 100,
    ...input,
  };
}

function draft(
  input: ProjectApplicationInput,
  expectedVersion = 0,
): SaveDraftInput {
  return {
    mint: input.mint,
    ownerWallet: input.ownerWallet,
    expectedVersion,
    graph: { nodes: [], edges: [] },
    compiledPlan: { recipients: [] },
    compiledHash: tokenHash(),
  };
}

test(
  "database migrations can run concurrently and verify previously applied checksums",
  { skip },
  async (t) => {
    const pool = await isolatedDatabase(t);
    await Promise.all([runMigrations(pool), runMigrations(pool)]);
    const { rows } = await pool.query<{ name: string }>(
      "SELECT name FROM feeos_schema_migrations",
    );
    assert.deepEqual(
      rows.map((row) => row.name).sort(),
      (await readdir(new URL("../migrations/", import.meta.url)))
        .filter((name) => name.endsWith(".sql"))
        .sort(),
    );
    await pool.query("UPDATE feeos_schema_migrations SET checksum = 'changed'");
    await assert.rejects(
      runMigrations(pool),
      /Applied database migration was changed/,
    );
  },
);

test(
  "a wallet challenge can create only one session under concurrent use",
  { skip },
  async (t) => {
    const pool = await isolatedDatabase(t);
    await runMigrations(pool);
    const auth = new PostgresAuthStore(pool);
    const wallet = key();
    const proof = challenge(wallet);
    const candidates = [session(wallet), session(wallet)];
    await auth.insertChallenge(proof);
    assert.deepEqual(await auth.findChallenge(proof.id), proof);
    const accepted = await Promise.all(
      candidates.map((candidate) =>
        auth.consumeChallengeAndCreateSession(proof.id, candidate, now),
      ),
    );
    assert.equal(accepted.filter(Boolean).length, 1);
    assert.equal(await auth.findChallenge(proof.id), null);
    const winner = candidates[accepted.indexOf(true)];
    assert.deepEqual(await auth.findSession(winner.tokenHash, now), winner);
    const loser = candidates[accepted.indexOf(false)];
    assert.equal(await auth.findSession(loser.tokenHash, now), null);
    assert.equal(await auth.findSession(winner.tokenHash, later), null);
    await auth.deleteSession(winner.tokenHash);
    assert.equal(await auth.findSession(winner.tokenHash, now), null);
  },
);

test(
  "a nonce that expires while sign-in waits for its row lock cannot create a session",
  { skip },
  async (t) => {
    const pool = await isolatedDatabase(t);
    await runMigrations(pool);
    const auth = new PostgresAuthStore(pool);
    const wallet = key();
    const credentials = session(wallet);
    const locker = await pool.connect();
    let consumption: Promise<boolean> | undefined;
    try {
      const start = new Date();
      const proof = challenge(wallet, new Date(start.getTime() + 1_000));
      await auth.insertChallenge(proof);
      const { rows: clients } = await locker.query<{ pid: number }>(
        "SELECT pg_backend_pid() AS pid",
      );
      await locker.query("BEGIN");
      await locker.query(
        "SELECT id FROM feeos_auth_challenges WHERE id = $1 FOR UPDATE",
        [proof.id],
      );
      consumption = auth.consumeChallengeAndCreateSession(
        proof.id,
        credentials,
        start,
      );
      const deadline = Date.now() + 5_000;
      while (true) {
        const { rows } = await pool.query<{ blocked: boolean }>(
          `SELECT EXISTS (
             SELECT 1 FROM pg_stat_activity
               WHERE $1::integer = ANY(pg_blocking_pids(pid))
           ) AS blocked`,
          [clients[0].pid],
        );
        if (rows[0].blocked) break;
        assert(Date.now() < deadline, "Sign-in did not wait for the row lock");
        await delay(10);
      }
      await delay(Math.max(0, proof.expiresAt.getTime() - Date.now()) + 15);
    } finally {
      try {
        await locker.query("ROLLBACK");
      } finally {
        locker.release();
      }
    }
    assert.equal(await consumption, false);
    assert.equal(await auth.findSession(credentials.tokenHash, now), null);
  },
);

test(
  "a failed session insert rolls back nonce consumption and expired or wrong-owner proofs remain unusable",
  { skip },
  async (t) => {
    const pool = await isolatedDatabase(t);
    await runMigrations(pool);
    const auth = new PostgresAuthStore(pool);
    const wallet = key();
    const [first, second, expired] = [
      challenge(wallet),
      challenge(wallet),
      challenge(wallet, now),
    ];
    await Promise.all(
      [first, second, expired].map((proof) => auth.insertChallenge(proof)),
    );
    const credentials = session(wallet);
    assert(
      await auth.consumeChallengeAndCreateSession(first.id, credentials, now),
    );
    assert.equal(
      await auth.consumeChallengeAndCreateSession(
        second.id,
        session(key()),
        now,
      ),
      false,
    );
    assert.equal(
      await auth.consumeChallengeAndCreateSession(
        expired.id,
        session(wallet),
        now,
      ),
      false,
    );
    await assert.rejects(
      auth.consumeChallengeAndCreateSession(second.id, credentials, now),
      { code: "23505" },
    );
    assert.deepEqual(await auth.findChallenge(second.id), second);
    assert(
      await auth.consumeChallengeAndCreateSession(
        second.id,
        session(wallet),
        now,
      ),
    );
  },
);

test(
  "one mint belongs to one project and self retries preserve its original on-chain snapshot",
  { skip },
  async (t) => {
    const pool = await isolatedDatabase(t);
    await runMigrations(pool);
    const projects = new PostgresProjectStore(pool);
    const first = application();
    const second = application({ mint: first.mint });
    const applications = [first, second];
    const results = await Promise.all(
      applications.map((input) => projects.submitApplication(input)),
    );
    assert.deepEqual(results.map(({ status }) => status).sort(), [
      "created",
      "mint_taken",
    ]);
    const winner =
      applications[results.findIndex(({ status }) => status === "created")];
    const loser =
      applications[results.findIndex(({ status }) => status === "mint_taken")];
    assert.equal(
      await projects.getOwnedProject(winner.mint, loser.ownerWallet),
      null,
    );
    assert.deepEqual(await projects.listOwnedProjects(loser.ownerWallet), []);
    assert.equal(
      (await projects.listOwnedProjects(winner.ownerWallet)).length,
      1,
    );
    const retried = await projects.submitApplication({
      ...winner,
      observedSlot: 200,
    });
    assert(retried.status === "existing");
    assert.equal(retried.project.observedSlot, winner.observedSlot);
    assert.equal(
      (await projects.getProjectForReview(winner.mint))?.status,
      "pending",
    );
  },
);

test(
  "operator review is terminal and approval requires a fresh chain observation",
  { skip },
  async (t) => {
    const pool = await isolatedDatabase(t);
    await runMigrations(pool);
    const projects = new PostgresProjectStore(pool);
    const input = application();
    await projects.submitApplication(input);
    assert.equal(
      await projects.reviewProject({
        mint: input.mint,
        decision: "approved",
        observedSlot: 99,
      }),
      null,
    );
    assert.equal(
      await projects.reviewProject({ mint: input.mint, decision: "approved" }),
      null,
    );
    assert.equal((await projects.listPendingProjects()).length, 1);
    const outcomes = await Promise.all([
      projects.reviewProject({
        mint: input.mint,
        decision: "approved",
        observedSlot: 101,
      }),
      projects.reviewProject({ mint: input.mint, decision: "rejected" }),
    ]);
    const winner = outcomes.filter((outcome) => outcome !== null);
    assert.equal(winner.length, 1);
    assert(winner[0].reviewedAt instanceof Date);
    assert.equal(
      winner[0].observedSlot,
      winner[0].status === "approved" ? 101 : input.observedSlot,
    );
    assert.deepEqual(await projects.listPendingProjects(), []);
    assert.equal(
      await projects.reviewProject({ mint: input.mint, decision: "rejected" }),
      null,
    );
  },
);

test(
  "approved project draft writes scope the owner and reject stale edits atomically",
  { skip },
  async (t) => {
    const pool = await isolatedDatabase(t);
    await runMigrations(pool);
    const projects = new PostgresProjectStore(pool);
    const input = application();
    const initial = draft(input);
    await projects.submitApplication(input);
    assert.deepEqual(await projects.saveDraft(initial), {
      status: "project_not_approved",
    });
    assert.equal(await projects.getDraft(input.mint, input.ownerWallet), null);
    assert(
      await projects.reviewProject({
        mint: input.mint,
        decision: "approved",
        observedSlot: 150,
      }),
    );
    const stranger = key();
    assert.deepEqual(
      await projects.saveDraft({ ...initial, ownerWallet: stranger }),
      { status: "not_found" },
    );
    const created = await Promise.all([
      projects.saveDraft(initial),
      projects.saveDraft({ ...initial, compiledHash: tokenHash() }),
    ]);
    assert.deepEqual(created.map(({ status }) => status).sort(), [
      "saved",
      "version_conflict",
    ]);
    assert.deepEqual(
      created.find(({ status }) => status === "version_conflict"),
      { status: "version_conflict", currentVersion: 1 },
    );
    const drafts = [draft(input, 1), draft(input, 1)];
    const updated = await Promise.all(
      drafts.map((item) => projects.saveDraft(item)),
    );
    assert.deepEqual(updated.map(({ status }) => status).sort(), [
      "saved",
      "version_conflict",
    ]);
    assert.deepEqual(
      updated.find(({ status }) => status === "version_conflict"),
      { status: "version_conflict", currentVersion: 2 },
    );
    const saved = updated.find((result) => result.status === "saved");
    assert(saved);
    assert.equal(saved.draft.version, 2);
    assert.deepEqual(
      await projects.getDraft(input.mint, input.ownerWallet),
      saved.draft,
    );
    assert.equal(await projects.getDraft(input.mint, stranger), null);
  },
);

test(
  "auth cleanup removes expired records without touching active credentials",
  { skip },
  async (t) => {
    const pool = await isolatedDatabase(t);
    await runMigrations(pool);
    const auth = new PostgresAuthStore(pool);
    const wallet = key();
    const expired = challenge(wallet, now);
    const active = challenge(wallet, new Date(later.getTime() + 60_000));
    const old = session(wallet);
    const current = { ...session(wallet), expiresAt: active.expiresAt };
    for (const proof of [expired, active, challenge(wallet), challenge(wallet)])
      await auth.insertChallenge(proof);
    const { rows } = await pool.query<{ id: string }>(
      "SELECT id FROM feeos_auth_challenges WHERE expires_at = $1 ORDER BY id",
      [later],
    );
    assert(await auth.consumeChallengeAndCreateSession(rows[0].id, old, now));
    assert(
      await auth.consumeChallengeAndCreateSession(rows[1].id, current, now),
    );
    await auth.pruneExpired(later);
    assert.equal(await auth.findChallenge(expired.id), null);
    assert.deepEqual(await auth.findChallenge(active.id), active);
    assert.equal(await auth.findSession(old.tokenHash, now), null);
    assert.deepEqual(await auth.findSession(current.tokenHash, later), current);
  },
);

test(
  "owner and review listings cap their size while individual mint lookup stays available",
  { skip },
  async (t) => {
    const pool = await isolatedDatabase(t);
    await runMigrations(pool);
    const projects = new PostgresProjectStore(pool);
    const owner = key();
    const firstMint = key();
    const otherMints = Array.from({ length: 100 }, key);
    await pool.query(
      `INSERT INTO feeos_projects (mint, owner_wallet, quote_mint, quote_token_program, quote_decimals, observed_slot, created_at)
       SELECT input.mint, $2, $3, $4, 9, 100, statement_timestamp() + input.position * interval '1 second'
       FROM unnest($1::text[]) WITH ORDINALITY AS input(mint, position)`,
      [
        [firstMint, ...otherMints],
        owner,
        application().quoteMint,
        application().quoteTokenProgram,
      ],
    );
    const owned = await projects.listOwnedProjects(owner);
    const pending = await projects.listPendingProjects();
    assert.equal(owned.length, 100);
    assert.equal(pending.length, 100);
    assert.equal(owned.at(-1)?.mint, otherMints[0]);
    assert.equal(pending[0].mint, firstMint);
    assert.equal(
      (await projects.getOwnedProject(firstMint, owner))?.mint,
      firstMint,
    );
  },
);
