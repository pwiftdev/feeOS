import { randomBytes } from "node:crypto";
import type { TestContext } from "node:test";
import pg from "pg";

const connectionString = process.env.FEEOS_TEST_DATABASE_URL;
export const skipDatabase = connectionString
  ? false
  : "Set FEEOS_TEST_DATABASE_URL for PostgreSQL integration tests";

export async function isolatedDatabase(t: TestContext) {
  const schema = `feeos_test_${randomBytes(8).toString("hex")}`;
  const admin = new pg.Pool({ connectionString });
  await admin.query(`CREATE SCHEMA ${schema}`);
  const pool = new pg.Pool({
    connectionString,
    options: `-c search_path=${schema}`,
  });
  t.after(async () => {
    try {
      await pool.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    } finally {
      await admin.end();
    }
  });
  return pool;
}
