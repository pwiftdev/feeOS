import { databasePool } from "../src/api/database-config.ts";
import { runMigrations } from "../src/db/migrate.ts";

const databaseUrl =
  process.env.FEEOS_MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
if (!databaseUrl && process.argv.includes("--if-configured")) {
  console.log("No database configured for this release");
} else if (!databaseUrl) {
  console.error("Set DATABASE_URL or FEEOS_MIGRATION_DATABASE_URL");
  process.exitCode = 1;
} else {
  try {
    const pool = databasePool(
      databaseUrl,
      process.env.FEEOS_DATABASE_CA,
      !!process.env.DYNO || process.env.NODE_ENV === "production",
    );
    try {
      await runMigrations(pool);
      console.log("feeOS database migrations applied");
    } finally {
      await pool.end();
    }
  } catch (error) {
    console.error(
      "feeOS database migration failed",
      error && typeof error === "object" && "code" in error ? error.code : "",
    );
    process.exitCode = 1;
  }
}
