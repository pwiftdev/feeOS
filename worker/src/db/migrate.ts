import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import type { Pool } from "pg";

const directory = new URL("../../migrations/", import.meta.url);
const migrationLock = [0x4645454f, 0x53444231];

export async function runMigrations(pool: Pool): Promise<void> {
  const files = (await readdir(directory))
    .filter((name) => /^[0-9]{3}_[a-z0-9_]+\.sql$/.test(name))
    .sort();
  if (!files.length) throw new Error("No feeOS database migrations found");
  const migrations = await Promise.all(
    files.map(async (name) => {
      const sql = await readFile(new URL(name, directory), "utf8");
      const checksum = createHash("sha256").update(sql).digest("hex");
      return { name, sql, checksum };
    }),
  );
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1, $2)", migrationLock);
    await client.query(`CREATE TABLE IF NOT EXISTS feeos_schema_migrations (
      name text PRIMARY KEY,
      checksum text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT statement_timestamp()
    )`);
    const { rows } = await client.query<{ name: string; checksum: string }>(
      "SELECT name, checksum FROM feeos_schema_migrations",
    );
    const existing = new Map(
      rows.map(({ name, checksum }) => [name, checksum]),
    );
    for (const { name, sql, checksum } of migrations) {
      const applied = existing.get(name);
      if (applied === checksum) continue;
      if (applied)
        throw new Error(`Applied database migration was changed: ${name}`);
      await client.query(sql);
      await client.query(
        "INSERT INTO feeos_schema_migrations (name, checksum) VALUES ($1, $2)",
        [name, checksum],
      );
    }
    await client.query("COMMIT");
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
