import type { Pool } from "pg";
import type { AuthChallenge, AuthSession, AuthStore } from "../auth/service.ts";

export class PostgresAuthStore implements AuthStore {
  readonly #pool: Pool;

  constructor(pool: Pool) {
    this.#pool = pool;
  }

  async insertChallenge(challenge: AuthChallenge): Promise<void> {
    await this.#pool.query(
      `INSERT INTO feeos_auth_challenges (id, wallet, nonce, issued_at, expires_at)
         VALUES ($1, $2, $3, $4, $5)`,
      [
        challenge.id,
        challenge.wallet,
        challenge.nonce,
        challenge.issuedAt,
        challenge.expiresAt,
      ],
    );
  }

  async findChallenge(id: string): Promise<AuthChallenge | null> {
    const { rows } = await this.#pool.query<AuthChallenge>(
      `SELECT id, wallet, nonce, issued_at AS "issuedAt", expires_at AS "expiresAt"
         FROM feeos_auth_challenges WHERE id = $1 AND consumed_at IS NULL`,
      [id],
    );
    return rows[0] ?? null;
  }

  async consumeChallengeAndCreateSession(
    challengeId: string,
    session: AuthSession,
    now: Date,
  ): Promise<boolean> {
    const { rowCount } = await this.#pool.query(
      `WITH locked AS MATERIALIZED (
         SELECT id FROM feeos_auth_challenges
           WHERE id = $1 AND wallet = $2 AND consumed_at IS NULL FOR UPDATE
       ), checked AS MATERIALIZED (
         SELECT id, GREATEST($3::timestamptz, clock_timestamp()) AS checked_at FROM locked
       ), consumed AS (
         UPDATE feeos_auth_challenges c SET consumed_at = checked.checked_at
           FROM checked WHERE c.id = checked.id
             AND c.issued_at <= checked.checked_at AND c.expires_at > checked.checked_at
             AND $5::timestamptz > checked.checked_at
           RETURNING c.wallet, c.consumed_at
       )
       INSERT INTO feeos_auth_sessions (token_hash, wallet, created_at, expires_at)
         SELECT $4, wallet, consumed_at, $5 FROM consumed`,
      [challengeId, session.wallet, now, session.tokenHash, session.expiresAt],
    );
    return rowCount === 1;
  }

  async findSession(tokenHash: string, now: Date): Promise<AuthSession | null> {
    const { rows } = await this.#pool.query<AuthSession>(
      `SELECT token_hash AS "tokenHash", wallet, expires_at AS "expiresAt"
         FROM feeos_auth_sessions
         WHERE token_hash = $1 AND expires_at > GREATEST($2::timestamptz, clock_timestamp())`,
      [tokenHash, now],
    );
    return rows[0] ?? null;
  }

  async deleteSession(tokenHash: string): Promise<void> {
    await this.#pool.query(
      "DELETE FROM feeos_auth_sessions WHERE token_hash = $1",
      [tokenHash],
    );
  }

  async pruneExpired(now: Date): Promise<void> {
    await this.#pool.query(
      `WITH expired_challenges AS (
         SELECT id FROM feeos_auth_challenges WHERE expires_at <= $1
           ORDER BY expires_at LIMIT 500 FOR UPDATE SKIP LOCKED
       ), removed_challenges AS (
         DELETE FROM feeos_auth_challenges c USING expired_challenges e WHERE c.id = e.id
       ), expired_sessions AS (
         SELECT token_hash FROM feeos_auth_sessions WHERE expires_at <= $1
           ORDER BY expires_at LIMIT 500 FOR UPDATE SKIP LOCKED
       )
       DELETE FROM feeos_auth_sessions s USING expired_sessions e WHERE s.token_hash = e.token_hash`,
      [now],
    );
  }
}
