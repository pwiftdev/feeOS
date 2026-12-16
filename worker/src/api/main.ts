import { once } from "node:events";
import { automationEnrollment } from "../automation/enrollment.ts";
import { automationWallets } from "../automation/wallet.ts";
import { createAirdropService } from "../airdrop/service.ts";
import { createActivationService } from "../activation/service.ts";
import { createWalletAuth } from "../auth/service.ts";
import { PostgresAuthStore } from "../db/auth.ts";
import { PostgresProjectStore } from "../db/projects.ts";
import { PostgresActivationStore } from "../db/activation.ts";
import { inspectPumpPreflight } from "../pump/preflight.ts";
import { connectToSolanaMainnet } from "../solana/connection.ts";
import { databasePool } from "./database-config.ts";
import { parseAddress } from "./http.ts";
import { createPilotRoutes } from "./pilot-routes.ts";
import { createPilotService } from "./pilot-service.ts";
import { createPreflightServer } from "./server.ts";
import { createRouterService } from "../router/service.ts";

async function start() {
  const endpoint = process.env.FEEOS_SOLANA_RPC_URL;
  const operatorToken = process.env.FEEOS_OPERATOR_TOKEN;
  const frontendOrigin = process.env.FEEOS_FRONTEND_ORIGIN;
  const databaseUrl = process.env.DATABASE_URL;
  const automationEnabled = process.env.FEEOS_ENABLE_AUTOMATION_ENROLLMENT === "1";
  const automationKey = process.env.FEEOS_AUTOMATION_WALLET_KEY;
  if (automationEnabled && (!databaseUrl || !automationKey))
    throw new Error("Automation enrollment requires the database and wallet encryption key");
  const activationEnabled = process.env.FEEOS_ENABLE_PUMP_ACTIVATION === "1";
  const strategyMint = process.env.FEEOS_FIRST_PARTY_MINT;
  if (strategyMint && !parseAddress(strategyMint))
    throw new Error("FEEOS_FIRST_PARTY_MINT must be a canonical Solana mint");
  const deployed = !!process.env.DYNO || process.env.NODE_ENV === "production";
  const port = Number(process.env.PORT ?? "8080");
  if (
    !endpoint ||
    !operatorToken ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65_535
  ) {
    throw new Error(
      "Set FEEOS_SOLANA_RPC_URL, FEEOS_OPERATOR_TOKEN, and a valid PORT",
    );
  }
  if (!!frontendOrigin !== !!databaseUrl)
    throw new Error(
      "Set both FEEOS_FRONTEND_ORIGIN and DATABASE_URL to enable the pilot",
    );
  if (activationEnabled && !databaseUrl)
    throw new Error("Pump activation requires the pilot database and frontend");
  if (frontendOrigin && deployed && !frontendOrigin.startsWith("https://"))
    throw new Error("The deployed frontend origin must use HTTPS");

  const connection = await connectToSolanaMainnet(endpoint).catch(() => {
    throw new Error("Could not verify the configured Solana mainnet RPC");
  });
  const pool = databaseUrl
    ? databasePool(databaseUrl, process.env.FEEOS_DATABASE_CA, deployed)
    : null;
  try {
    if (pool) {
      pool.on("error", () =>
        console.error("An idle database connection was lost"),
      );
      const requiredMigrations = [
        "001_auth_projects_workflows.sql",
        "005_fee_router.sql",
        "006_permanent_automation.sql",
        "007_airdrops.sql",
        "008_automation_action_legs.sql",
        ...(activationEnabled ? ["002_project_activation.sql"] : []),
      ];
      const installed = await pool
        .query<{ ready: boolean }>(
          "SELECT COUNT(*) = $2::integer AS ready FROM feeos_schema_migrations WHERE name = ANY($1)",
          [requiredMigrations, requiredMigrations.length],
        )
        .catch(() => {
          throw new Error(
            "Could not read the feeOS schema. Check the PostgreSQL connection and run the release migrations.",
          );
        });
      if (!installed.rows[0]?.ready)
        throw new Error("The feeOS database migration is missing");
    }
    const authStore =
      pool && frontendOrigin ? new PostgresAuthStore(pool) : null;
    const stores =
      pool && frontendOrigin && authStore
        ? {
            auth: createWalletAuth({
              origin: frontendOrigin,
              store: authStore,
            }),
            projects: new PostgresProjectStore(pool),
          }
        : null;
    const server = createPreflightServer({
      operatorToken,
      maxInFlight: 12,
      inspect: (mint, creator) =>
        inspectPumpPreflight(connection, mint, creator),
      pilot: stores
        ? (inspect, authorize, gate) =>
            createPilotRoutes(
              stores.auth,
              createPilotService(stores.projects, inspect),
              authorize,
              activationEnabled && pool
                ? createActivationService(
                    stores.projects,
                    new PostgresActivationStore(pool),
                    connection,
                    strategyMint,
                  )
                : undefined,
              gate,
              !!process.env.DYNO,
              pool ? createRouterService(pool, connection) : undefined,
              pool ? createAirdropService(pool, connection) : undefined,
              pool && automationEnabled && automationKey
                ? automationEnrollment(pool, connection, automationWallets(automationKey))
                : undefined,
            )
        : undefined,
    });
    server.listen(port, process.env.PORT ? "0.0.0.0" : "127.0.0.1");
    await once(server, "listening");
    const prune =
      authStore &&
      setInterval(() => {
        void authStore
          .pruneExpired(new Date())
          .catch(() =>
            console.error("Could not prune expired wallet sign-ins"),
          );
      }, 60_000).unref();
    const close = () => {
      if (prune) clearInterval(prune);
      server.close(() => {
        void pool?.end();
      });
    };
    process.once("SIGTERM", close);
    process.once("SIGINT", close);
    console.log(
      `feeOS API listening on port ${port} (${stores ? "pilot" : "operator preflight"})`,
    );
  } catch (error) {
    await pool?.end();
    throw error;
  }
}

try {
  await start();
} catch (error) {
  console.error(
    error instanceof Error ? error.message : "Unable to start feeOS API",
  );
  process.exitCode = 1;
}
