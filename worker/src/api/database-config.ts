import pg from "pg";

export function databasePool(
  connectionString: string,
  ca?: string,
  requireTls = false,
) {
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    throw new Error("Invalid database connection URL");
  }
  if (!["postgres:", "postgresql:"].includes(url.protocol))
    throw new Error("Invalid database protocol");
  const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  for (const setting of [
    "ssl",
    "sslmode",
    "sslrootcert",
    "sslcert",
    "sslkey",
    "uselibpqcompat",
    "host",
  ])
    url.searchParams.delete(setting);
  return new pg.Pool({
    connectionString: url.toString(),
    ssl:
      requireTls || !loopback
        ? {
            rejectUnauthorized: true,
            minVersion: "TLSv1.2",
            ...(ca ? { ca } : {}),
          }
        : false,
    max: 8,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 5_000,
  });
}
