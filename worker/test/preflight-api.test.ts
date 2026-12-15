import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { test, type TestContext } from "node:test";
import { Keypair } from "@solana/web3.js";
import { createPreflightServer } from "../src/api/server.ts";
import { PumpProjectError } from "../src/pump/project.ts";

const mint = Keypair.generate().publicKey.toBase58();
const operatorToken = "local-fixture-operator-token-0123456789";
const headers = { Authorization: `Bearer ${operatorToken}` };
const path = `/v1/pump/projects/${mint}`;

type Options = Parameters<typeof createPreflightServer>[0];

async function start(t: TestContext, options: Omit<Options, "operatorToken">) {
  const server = createPreflightServer({ operatorToken, ...options });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(
    () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  );
  const address = server.address();
  assert(address && typeof address !== "string");
  return (path: string, init?: RequestInit) =>
    fetch(`http://127.0.0.1:${address.port}${path}`, init);
}

test("the health check is public; operator endpoints reject bad credentials, requests and methods without RPC calls", async (t) => {
  const request = await start(t, {
    inspect: async () => assert.fail("unexpected RPC call"),
  });
  const health = await request("/healthz");
  assert.equal(health.status, 200);
  assert.equal(health.headers.get("cache-control"), "no-store");
  assert.equal(health.headers.get("access-control-allow-origin"), null);
  assert.deepEqual(await health.json(), { status: "ok" });
  assert.equal((await request(path)).status, 401);
  assert.equal(
    (await request(path, { headers: { Authorization: "Bearer incorrect" } }))
      .status,
    401,
  );
  assert.equal(
    (await request(`${path}?creator=${mint}&creator=${mint}`, { headers }))
      .status,
    400,
  );
  assert.equal(
    (await request(`${path}?rpc=https://example.com`, { headers })).status,
    400,
  );
  assert.equal(
    (await request("/v1/pump/projects/not-a-mint", { headers })).status,
    400,
  );
  const post = await request(path, { method: "POST", headers });
  assert.equal(post.status, 405);
  assert.equal(post.headers.get("allow"), "GET");
  assert.equal((await request("/v1/pump/claim", { headers })).status, 404);
});

test("operator read errors distinguish ineligible mints from RPC outages without returning upstream details", async (t) => {
  let rejectMint = true;
  const request = await start(t, {
    inspect: async (key) => {
      assert.equal(key.toBase58(), mint);
      if (rejectMint)
        throw new PumpProjectError("unsupported_fee_mode", "test chain data");
      throw new Error("fixture provider URL with a secret token");
    },
  });
  const rejected = await request(path, { headers });
  assert.equal(rejected.status, 422);
  assert.deepEqual(await rejected.json(), { error: "unsupported_fee_mode" });
  rejectMint = false;
  const outage = await request(path, { headers });
  assert.equal(outage.status, 502);
  assert.deepEqual(await outage.json(), { error: "rpc_unavailable" });
});

test("operator reads stop at the concurrent RPC limit and accept new work after a failed read", async (t) => {
  const gate = new EventEmitter();
  const entered = once(gate, "entered");
  const release = once(gate, "released");
  let calls = 0;
  const request = await start(t, {
    maxInFlight: 1,
    inspect: async () => {
      calls++;
      gate.emit("entered");
      await release;
      throw new Error("fixture RPC timeout");
    },
  });
  const first = request(path, { headers });
  await entered;
  try {
    const busy = await request(path, { headers });
    assert.equal(busy.status, 503);
    assert.equal(busy.headers.get("retry-after"), "2");
    assert.equal(calls, 1);
  } finally {
    gate.emit("released");
  }
  assert.equal((await first).status, 502);
  assert.equal((await request(path, { headers })).status, 502);
  assert.equal(calls, 2);
});

test("an authorized preflight returns the mint and quote in a versioned read-only route", async (t) => {
  const creator = Keypair.generate().publicKey.toBase58();
  const quote = Keypair.generate().publicKey.toBase58();
  const result = {
    mint,
    phase: "bonding",
    slot: 55,
    quoteMint: quote,
    quoteTokenProgram: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
    quoteDecimals: 6,
    creator,
    pool: null,
    feeSharing: null,
    setup: {
      status: "setup_available",
      nextStep: "create",
      authority: creator,
      irreversible: false,
    },
  } as const;
  const request = await start(t, {
    inspect: async (requestedMint, requestedCreator) => {
      assert.equal(requestedMint.toBase58(), mint);
      assert.equal(requestedCreator?.toBase58(), creator);
      return result;
    },
  });
  const response = await request(`${path}?creator=${creator}`, { headers });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), result);
});
