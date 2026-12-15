import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";
import { TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import { Keypair } from "@solana/web3.js";
import bs58 from "bs58";
import pg from "pg";
import { createPilotRoutes } from "../src/api/pilot-routes.ts";
import { createPilotService } from "../src/api/pilot-service.ts";
import { createPreflightServer } from "../src/api/server.ts";
import { createWalletAuth } from "../src/auth/service.ts";
import { PostgresAuthStore } from "../src/db/auth.ts";
import { runMigrations } from "../src/db/migrate.ts";
import { PostgresProjectStore } from "../src/db/projects.ts";

const databaseUrl = process.env.FEEOS_TEST_DATABASE_URL;
const origin = "https://pilot.feeos.app";
const address = () => Keypair.generate().publicKey.toBase58();
const operatorToken = randomBytes(32).toString("hex");

function wallet() {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const key = publicKey.export({ format: "jwk" }).x!;
  return {
    address: bs58.encode(Buffer.from(key, "base64url")),
    sign: (message: string) =>
      bs58.encode(sign(null, Buffer.from(message), privateKey)),
  };
}

function splitGraph(recipients: string[]) {
  const nodes = [
    {
      id: "source",
      data: {
        moduleType: "creator_fees",
        sourcePlatform: "Pump.fun",
        enabled: true,
      },
    },
    { id: "vault", data: { moduleType: "vault", enabled: true } },
    {
      id: "split",
      data: {
        moduleType: "split",
        enabled: true,
        outputs: [
          { id: "first", basisPoints: 6000 },
          { id: "second", basisPoints: 4000 },
        ],
      },
    },
    ...recipients.map((address, index) => ({
      id: `wallet-${index}`,
      data: { moduleType: "wallet", address, enabled: true },
    })),
  ];
  const edges = [
    { id: "source-vault", source: "source", target: "vault" },
    { id: "vault-split", source: "vault", target: "split" },
    {
      id: "split-1",
      source: "split",
      sourceHandle: "first",
      target: "wallet-0",
    },
    {
      id: "split-2",
      source: "split",
      sourceHandle: "second",
      target: "wallet-1",
    },
  ];
  return { nodes, edges };
}

test(
  "pilot API signs in wallet owners, reviews live authority, and saves an isolated versioned split",
  { skip: !databaseUrl },
  async () => {
    const schema = `pilot_test_${randomBytes(8).toString("hex")}`;
    const admin = new pg.Pool({ connectionString: databaseUrl });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const pool = new pg.Pool({
      connectionString: databaseUrl,
      options: `-c search_path=${schema}`,
    });
    try {
      await runMigrations(pool);
      const proof = wallet();
      const anotherWallet = wallet();
      const mint = address();
      const quote = address();
      let authority = proof.address;
      const server = createPreflightServer({
        operatorToken,
        async inspect(mintKey, creator) {
          return {
            mint: mintKey.toBase58(),
            phase: "bonding",
            slot: 9000,
            quoteMint: quote,
            quoteTokenProgram: TOKEN_2022_PROGRAM_ID.toBase58(),
            quoteDecimals: 6,
            creator: authority,
            pool: null,
            feeSharing: null,
            setup:
              creator?.toBase58() !== authority
                ? {
                    status: "creator_mismatch",
                    authority,
                    nextStep: null,
                    irreversible: false,
                  }
                : {
                    status: "setup_available",
                    authority,
                    nextStep: "create",
                    irreversible: false,
                  },
          };
        },
        pilot: (inspect, authorize) =>
          createPilotRoutes(
            createWalletAuth({ origin, store: new PostgresAuthStore(pool) }),
            createPilotService(new PostgresProjectStore(pool), inspect),
            authorize,
          ),
      });
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      try {
        const listener = server.address();
        assert(listener && typeof listener !== "string");
        const base = `http://127.0.0.1:${listener.port}`;
        function request(
          path: string,
          method: string,
          input?: unknown,
          cookie?: string,
          override: Record<string, string> = {},
        ) {
          return fetch(`${base}${path}`, {
            method,
            headers: {
              Origin: origin,
              ...(input === undefined
                ? {}
                : { "Content-Type": "application/json" }),
              ...(cookie ? { Cookie: cookie } : {}),
              ...override,
            },
            ...(input === undefined ? {} : { body: JSON.stringify(input) }),
          });
        }
        async function logIn(signer: ReturnType<typeof wallet>) {
          const challenge = await request("/v1/auth/challenges", "POST", {
            wallet: signer.address,
          });
          assert.equal(challenge.status, 201);
          const { challengeId, message } = await challenge.json();
          const data = {
            challengeId,
            wallet: signer.address,
            signature: signer.sign(message),
          };
          const login = await request("/v1/auth/sessions", "POST", data);
          assert.equal(login.status, 201);
          const output = await login.json();
          assert.equal(output.wallet, signer.address);
          assert(!("token" in output));
          const cookie = login.headers.get("set-cookie")!;
          assert.match(
            cookie,
            /^__Host-feeos_session=.+; Path=\/; HttpOnly; SameSite=Strict; Secure;/,
          );
          assert.equal(
            (await request("/v1/auth/sessions", "POST", data)).status,
            401,
          );
          return cookie.split(";")[0];
        }

        const cors = await request("/v1/projects", "OPTIONS");
        assert.equal(cors.status, 204);
        assert.equal(cors.headers.get("access-control-allow-origin"), origin);
        assert.equal(
          cors.headers.get("access-control-allow-credentials"),
          "true",
        );
        const untrusted = await request(
          "/v1/auth/challenges",
          "POST",
          { wallet: proof.address },
          undefined,
          { Origin: "https://other.example" },
        );
        assert.equal(untrusted.status, 403);
        assert.equal(
          untrusted.headers.get("access-control-allow-origin"),
          null,
        );
        const cookie = await logIn(proof);
        const other = await logIn(anotherWallet);
        const own = `/v1/projects/${mint}`;
        const operator = `/v1/operator/projects/${mint}/review`;
        const authorization = { Authorization: `Bearer ${operatorToken}` };
        const applied = await request(
          "/v1/projects",
          "POST",
          { mint, ownerWallet: anotherWallet.address },
          cookie,
        );
        assert.equal(applied.status, 201);
        assert.equal((await applied.json()).project.ownerWallet, proof.address);
        assert.equal(
          (await request("/v1/projects", "POST", { mint }, cookie)).status,
          200,
        );
        assert.equal((await request(own, "GET", undefined, other)).status, 404);
        assert.equal(
          (
            await request(
              `${own}/draft`,
              "PUT",
              { expectedVersion: 0, graph: {} },
              cookie,
            )
          ).status,
          403,
        );
        assert.equal(
          (await request(operator, "POST", { decision: "approved" }, cookie))
            .status,
          401,
        );
        authority = anotherWallet.address;
        assert.equal(
          (
            await request(
              operator,
              "POST",
              { decision: "approved" },
              undefined,
              authorization,
            )
          ).status,
          422,
        );
        authority = proof.address;
        const approved = await request(
          operator,
          "POST",
          { decision: "approved" },
          undefined,
          authorization,
        );
        assert.equal(approved.status, 200);
        assert.equal((await approved.json()).project.status, "approved");
        const recipients = [address(), address()];
        const draft = { expectedVersion: 0, graph: splitGraph(recipients) };
        const saves = await Promise.all([
          request(`${own}/draft`, "PUT", draft, cookie),
          request(`${own}/draft`, "PUT", draft, cookie),
        ]);
        assert.deepEqual(saves.map(({ status }) => status).sort(), [200, 409]);
        const detail = await request(own, "GET", undefined, cookie);
        const saved = await detail.json();
        assert.equal(saved.draft.version, 1);
        assert.equal(saved.project.quoteMint, quote);
        const preview = await request(
          `${own}/draft/preview`,
          "POST",
          { amount: "0.000007", version: 1 },
          cookie,
        );
        assert.equal(preview.status, 200);
        const output = await preview.json();
        assert.equal(output.totalBaseUnits, "7");
        assert.equal(output.quoteMint, quote);
        assert.equal(
          output.recipients.reduce(
            (sum: number, entry: { amountBaseUnits: string }) =>
              sum + Number(entry.amountBaseUnits),
            0,
          ),
          7,
        );
        assert.equal(
          (
            await request(
              `${own}/draft/preview`,
              "POST",
              { amount: "0.000007", version: 0 },
              cookie,
            )
          ).status,
          409,
        );
        assert.equal(
          (await request("/v1/auth/session", "DELETE", undefined, cookie))
            .status,
          200,
        );
        assert.equal(
          (await request(own, "GET", undefined, cookie)).status,
          401,
        );
        const responses = await Promise.all(
          Array.from({ length: 25 }, (_, index) =>
            request("/v1/auth/challenges", "POST", {}, undefined, {
              "X-Forwarded-For": `192.0.2.${index + 1}`,
            }),
          ),
        );
        const limited = responses.filter(({ status }) => status === 429);
        assert(
          limited.length >= 5,
          "spoofed headers cannot bypass a loopback limit",
        );
        assert(Number(limited[0].headers.get("retry-after")) > 0);
      } finally {
        await new Promise<void>((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve())),
        );
      }
    } finally {
      await pool.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    }
  },
);
