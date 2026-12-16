import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { AccountLayout, MintLayout, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import {
  ComputeBudgetProgram,
  Keypair,
  PACKET_DATA_SIZE,
  VersionedTransaction,
  type Connection,
} from "@solana/web3.js";
import bs58 from "bs58";
import type { Pool } from "pg";
import {
  estimateAirdrop,
  parseAirdropInput,
  parseTokenAmount,
  BATCHES_PER_PROMPT,
  prepareAirdropBatches,
} from "../src/airdrop/plan.ts";
import { createAirdropService } from "../src/airdrop/service.ts";
import { operatorAuth, sendError } from "../src/api/http.ts";
import { createPilotRoutes } from "../src/api/pilot-routes.ts";
import { runMigrations } from "../src/db/migrate.ts";
import { isolatedDatabase, skipDatabase as skip } from "./support/database.ts";


type Outcome = "processed" | "confirmed" | "ok" | "failed" | null;

function fixture(recipientCount: number) {
  const payer = Keypair.generate();
  const wallet = payer.publicKey.toBase58();
  const mint = Keypair.generate().publicKey;
  let blockhash = Keypair.generate().publicKey.toBase58();
  let lastValidBlockHeight = 150;
  const input = {
    mint: mint.toBase58(),
    amount: "12.3456",
    recipients: Array.from({ length: recipientCount }, () =>
      Keypair.generate().publicKey.toBase58(),
    ),
  };
  const mintData = Buffer.alloc(MintLayout.span);
  MintLayout.encode(
    {
      mintAuthorityOption: 0,
      mintAuthority: payer.publicKey,
      supply: 10_000_000_000n,
      decimals: 6,
      isInitialized: true,
      freezeAuthorityOption: 0,
      freezeAuthority: payer.publicKey,
    },
    mintData,
  );
  const tokenData = Buffer.alloc(AccountLayout.span);
  AccountLayout.encode(
    {
      mint,
      owner: payer.publicKey,
      amount: 10_000_000_000n,
      delegateOption: 0,
      delegate: payer.publicKey,
      state: 1,
      isNativeOption: 0,
      isNative: 0n,
      delegatedAmount: 0n,
      closeAuthorityOption: 0,
      closeAuthority: payer.publicKey,
    },
    tokenData,
  );
  const submitted: string[] = [];
  const outcomes = new Map<string, Outcome>();
  let height = 50;
  let balance = 2_000_000_000;
  let throwAfterAccept = false;
  let simulateFailure = false;
  const rpc = {
    async getAccountInfo(address: typeof mint) {
      return {
        owner: TOKEN_PROGRAM_ID,
        data: address.equals(mint) ? mintData : tokenData,
      };
    },
    async getMultipleAccountsInfo(addresses: unknown[]) {
      assert.ok(addresses.length <= 100);
      return addresses.map(() => null);
    },
    async getBalance() {
      return balance;
    },
    async getMinimumBalanceForRentExemption(bytes: number) {
      if (bytes === 0) return 890_880;
      assert.equal(bytes, AccountLayout.span);
      return 2_039_280;
    },
    async getRecentPrioritizationFees() {
      return [0, 5_000, 40_000, 70_000, 9_000_000].map((prioritizationFee, slot) => ({
        slot,
        prioritizationFee,
      }));
    },
    async getLatestBlockhash() {
      return { blockhash, lastValidBlockHeight };
    },
    async getBlockHeight() {
      return height;
    },
    async getFeeForMessage() {
      return { value: 5_000 };
    },
    async simulateTransaction() {
      return { value: { err: simulateFailure ? "InsufficientFundsForRent" : null } };
    },
    async getSignatureStatuses(signatures: string[]) {
      return {
        value: signatures.map((signature) => {
          const outcome = outcomes.get(signature) ?? null;
          if (outcome === null) return null;
          return {
            confirmationStatus:
              outcome === "processed" || outcome === "confirmed"
                ? outcome
                : "finalized",
            err:
              outcome === "failed"
                ? { InstructionError: [0, "InvalidArgument"] }
                : null,
          };
        }),
      };
    },
    async sendRawTransaction(bytes: Uint8Array) {
      const signature = bs58.encode(
        VersionedTransaction.deserialize(bytes).signatures[0],
      );
      submitted.push(signature);
      if (throwAfterAccept)
        throw new Error("RPC connection lost after acceptance");
      return signature;
    },
  };
  function sign(unsigned: string, signer = payer) {
    const tx = VersionedTransaction.deserialize(
      Buffer.from(unsigned, "base64"),
    );
    if (signer.publicKey.equals(payer.publicKey)) tx.sign([signer]);
    return Buffer.from(tx.serialize()).toString("base64");
  }
  return {
    connection: rpc as unknown as Connection,
    input,
    wallet,
    sign,
    submitted,
    advancePastExpiry() {
      height = lastValidBlockHeight + 1;
    },
    renewBlockhash() {
      blockhash = Keypair.generate().publicKey.toBase58();
      lastValidBlockHeight = height + 150;
    },
    setBalance(lamports: number) {
      balance = lamports;
    },
    settle(signature: string, outcome: Outcome) {
      outcomes.set(signature, outcome);
    },
    settleAll(outcome: Outcome) {
      for (const signature of submitted) outcomes.set(signature, outcome);
    },
    interruptBroadcast() {
      throwAfterAccept = true;
    },
    rejectSimulation(value: boolean) {
      simulateFailure = value;
    },
  };
}

test("airdrop validates recipient limits, duplicates, wallet ownership and exact token amounts", () => {
  const { input, wallet } = fixture(3);
  assert.throws(
    () =>
      parseAirdropInput(
        { ...input, recipients: Array(501).fill(wallet) },
        wallet,
      ),
    /invalid_airdrop_count/,
  );
  assert.throws(
    () =>
      parseAirdropInput(
        { ...input, recipients: [...input.recipients, wallet] },
        wallet,
      ),
    /invalid_airdrop_recipient:3$/,
  );
  assert.throws(
    () =>
      parseAirdropInput(
        { ...input, recipients: [input.recipients[0], "not-an-address"] },
        wallet,
      ),
    /invalid_airdrop_recipient:1$/,
  );
  assert.throws(
    () =>
      parseAirdropInput(
        { ...input, recipients: [...input.recipients, input.recipients[1]] },
        wallet,
      ),
    /duplicate_recipient:3$/,
  );
  assert.throws(
    () => parseTokenAmount("1.234", 2, 1),
    /invalid_airdrop_amount/,
  );
  assert.throws(
    () => parseTokenAmount("18446744073709551615", 0, 2),
    /invalid_airdrop_amount/,
  );
  assert.equal(parseTokenAmount("0.000000001", 9, 500), 1n);
});

test("500-recipient quote includes every address, signature and priority fees, and associated-account rent", async () => {
  const { input, wallet, connection } = fixture(500);
  const quote = await estimateAirdrop(
    connection,
    wallet,
    parseAirdropInput({ ...input }, wallet),
  );
  assert.deepEqual(
    quote.batches.flatMap((batch) => batch.recipients),
    input.recipients,
  );
  assert.equal(quote.totalBaseUnits, "6172800000");
  // Median of the recent fees, inside the modest cap.
  assert.equal(quote.priorityMicroLamports, 40_000);
  assert.equal(quote.reserveLamports, 890_880);
  for (const batch of quote.batches) {
    assert.equal(
      batch.priorityFee,
      Math.ceil((batch.computeUnits * 40_000) / 1_000_000),
    );
    assert.equal(batch.transactionFee, 5_000 + batch.priorityFee);
    assert.ok(batch.computeUnits <= 1_400_000);
  }
  assert.equal(
    quote.transactionFee,
    quote.batches.length * 5_000 + quote.priorityFee,
  );
  assert.equal(quote.accountRent, 500 * 2_039_280);
  // Every batch but the last is full; the compute-budget instructions still fit.
  const sizes = quote.batches.map((batch) => batch.recipients.length);
  assert.ok(sizes[0] >= 8, `only ${sizes[0]} recipients per batch`);
  assert.ok(sizes.slice(0, -1).every((size) => size === sizes[0]));

  const indexes = Array.from(
    { length: Math.min(BATCHES_PER_PROMPT, quote.batches.length) },
    (_, index) => index,
  );
  const prepared = await prepareAirdropBatches(
    connection,
    wallet,
    quote,
    indexes,
  );
  assert.deepEqual(
    prepared.map(({ index }) => index),
    indexes,
  );
  for (const { index, transaction } of prepared) {
    const bytes = Buffer.from(transaction, "base64");
    assert.ok(bytes.length <= PACKET_DATA_SIZE);
    assert.ok(transaction.length <= 1644);
    const { message } = VersionedTransaction.deserialize(bytes);
    const budget = message.staticAccountKeys.findIndex((key) =>
      key.equals(ComputeBudgetProgram.programId),
    );
    assert.deepEqual(
      message.compiledInstructions
        .slice(0, 2)
        .map((instruction) => instruction.programIdIndex),
      [budget, budget],
    );
    assert.equal(
      message.compiledInstructions.length,
      2 + quote.batches[index].recipients.length * 2,
    );
  }
});

function interruptWrite(
  pool: Pool,
  action: "before_receipt_commit" | "after_signed_commit",
) {
  let failed = false;
  return new Proxy(pool, {
    get(target, property) {
      if (property !== "query") return Reflect.get(target, property);
      return async (query: string, params: unknown[]) => {
        if (!failed && query.includes("UPDATE feeos_airdrops")) {
          const changes = params[2];
          const receipts = params[3];
          if (action === "before_receipt_commit" && receipts !== "[]") {
            failed = true;
            throw new Error("database lost before receipt commit");
          }
          if (
            action === "after_signed_commit" &&
            typeof changes === "string" &&
            changes.includes('"state":"signed"')
          ) {
            failed = true;
            await target.query(query, params);
            throw new Error("process stopped after signed journal commit");
          }
        }
        return target.query(query, params);
      };
    },
  });
}

async function started(pool: Pool, recipients: number) {
  await runMigrations(pool);
  const f = fixture(recipients);
  const service = createAirdropService(pool, f.connection);
  const quote = await service.quote(f.wallet, { ...f.input });
  const airdrop = await service.create(f.wallet, {
    ...f.input,
    maxLamports: quote.accountRent + quote.transactionFee,
  });
  return { f, service, quote, airdrop };
}

test(
  "durable airdrop recovers from a crash after journaling, ambiguous broadcast, and receipt write failure",
  { skip },
  async (t) => {
    const pool = await isolatedDatabase(t);
    const { f, service, quote, airdrop } = await started(pool, 30);
    assert.ok(quote.batches.length > 1);
    await assert.rejects(
      () =>
        service.create(f.wallet, {
          ...f.input,
          maxLamports: quote.accountRent + quote.transactionFee,
        }),
      /airdrop_in_progress/,
    );
    const { transactions } = await service.prepare(f.wallet, airdrop.id, 0);
    assert.equal(transactions.length, quote.batches.length);
    const [first] = transactions;
    await assert.rejects(
      () => service.submit(f.wallet, airdrop.id, 0, first.transaction),
      /transaction_unsigned/,
    );

    const crashing = createAirdropService(
      interruptWrite(pool, "after_signed_commit"),
      f.connection,
    );
    await assert.rejects(
      () => crashing.submit(f.wallet, airdrop.id, 0, f.sign(first.transaction)),
      /process stopped/,
    );
    assert.equal(f.submitted.length, 0);

    const journal = await service.latest(f.wallet);
    assert.equal(journal?.batches[0].state, "pending");
    const signature = journal.batches[0].signature;
    assert.ok(signature);
    f.interruptBroadcast();
    await service.rebroadcast(f.wallet, airdrop.id);
    assert.deepEqual(f.submitted, [signature]);
    await assert.rejects(
      () => service.submit(f.wallet, airdrop.id, 0, f.sign(first.transaction)),
      /airdrop_batch_pending/,
    );
    // The signed batch is never rebuilt; preparing again skips it.
    const again = await service.prepare(f.wallet, airdrop.id, 0);
    assert.ok(again.transactions.every(({ index }) => index !== 0));
    await assert.rejects(
      () => service.stop(f.wallet, airdrop.id),
      /airdrop_batch_pending/,
    );

    f.settle(signature, "confirmed");
    assert.equal(
      (await service.latest(f.wallet))?.batches[0].state,
      "confirmed",
    );
    await service.rebroadcast(f.wallet, airdrop.id);
    assert.deepEqual(f.submitted, [signature]);

    f.settle(signature, "ok");
    const failing = createAirdropService(
      interruptWrite(pool, "before_receipt_commit"),
      f.connection,
    );
    await assert.rejects(
      () => failing.latest(f.wallet),
      /database lost before receipt commit/,
    );
    const recovered = await service.latest(f.wallet);
    assert.equal(recovered?.batches[0].state, "finalized");
    assert.deepEqual(recovered?.receipts, [
      { index: 0, signature, status: "finalized" },
    ]);
    assert.deepEqual(f.submitted, [signature]);

    const stopped = await service.stop(f.wallet, airdrop.id);
    assert.equal(stopped.status, "stopped");
    assert.deepEqual(
      stopped.batches.map(({ state }) => state),
      ["finalized", ...stopped.batches.slice(1).map(() => "ready")],
    );
    assert.equal((await service.latest(f.wallet))?.status, "stopped");
  },
);

test(
  "an expired batch that never landed is marked dropped and can be prepared again",
  { skip },
  async (t) => {
    const pool = await isolatedDatabase(t);
    const { f, service, airdrop } = await started(pool, 1);
    const [prepared] = (await service.prepare(f.wallet, airdrop.id, 0))
      .transactions;
    const submitted = await service.submit(
      f.wallet,
      airdrop.id,
      0,
      f.sign(prepared.transaction),
    );
    const signature = submitted.batches[0].signature;
    assert.ok(signature);
    await assert.rejects(
      () => service.prepare(f.wallet, airdrop.id, 0),
      /airdrop_batch_pending/,
    );

    // The finalized chain passes the blockhash window and history has no record.
    f.advancePastExpiry();
    const dropped = await service.latest(f.wallet);
    assert.equal(dropped?.status, "active");
    assert.equal(dropped.batches[0].state, "ready");
    assert.deepEqual(dropped.receipts, [
      { index: 0, signature, status: "dropped" },
    ]);
    await service.rebroadcast(f.wallet, airdrop.id);
    assert.deepEqual(f.submitted, [signature]);

    f.renewBlockhash();
    const [retry] = (await service.prepare(f.wallet, airdrop.id, 0))
      .transactions;
    assert.equal(retry.index, 0);
    assert.notEqual(retry.transaction, prepared.transaction);
    const resent = await service.submit(
      f.wallet,
      airdrop.id,
      0,
      f.sign(retry.transaction),
    );
    const second = resent.batches[0].signature;
    assert.ok(second && second !== signature);
    f.settle(second, "ok");
    const done = await service.latest(f.wallet);
    assert.equal(done?.status, "completed");
    assert.deepEqual(
      done.receipts.map(({ status }) => status),
      ["dropped", "finalized"],
    );

    // A dropped batch no longer blocks stopping or a new airdrop either.
    const next = await started(pool, 1);
    const nextDrop = next.airdrop;
    const [only] = (await next.service.prepare(next.f.wallet, nextDrop.id, 0))
      .transactions;
    await next.service.submit(
      next.f.wallet,
      nextDrop.id,
      0,
      next.f.sign(only.transaction),
    );
    next.f.advancePastExpiry();
    assert.equal(
      (await next.service.stop(next.f.wallet, nextDrop.id)).status,
      "stopped",
    );
    const fresh = await next.service.quote(next.f.wallet, { ...next.f.input });
    next.f.renewBlockhash();
    assert.equal(
      (
        await next.service.create(next.f.wallet, {
          ...next.f.input,
          maxLamports: fresh.accountRent + fresh.transactionFee,
        })
      ).status,
      "active",
    );
  },
);

test(
  "a still-landing batch is not dropped before the finalized chain passes its window",
  { skip },
  async (t) => {
    const pool = await isolatedDatabase(t);
    const { f, service, airdrop } = await started(pool, 1);
    const [prepared] = (await service.prepare(f.wallet, airdrop.id, 0))
      .transactions;
    const { batches } = await service.submit(
      f.wallet,
      airdrop.id,
      0,
      f.sign(prepared.transaction),
    );
    f.settle(batches[0].signature!, "processed");
    f.advancePastExpiry();
    const pending = await service.latest(f.wallet);
    assert.equal(pending?.batches[0].state, "pending");
    assert.deepEqual(pending.receipts, []);
  },
);

test(
  "batches prepared together are signed once, submitted one by one and never resent",
  { skip },
  async (t) => {
    const pool = await isolatedDatabase(t);
    const { f, service, quote, airdrop } = await started(pool, 30);
    const { transactions } = await service.prepare(f.wallet, airdrop.id, 0);
    assert.equal(transactions.length, quote.batches.length);
    for (const { index, transaction } of transactions) {
      const view = await service.submit(
        f.wallet,
        airdrop.id,
        index,
        f.sign(transaction),
      );
      assert.equal(view.batches[index].state, "pending");
      await assert.rejects(
        () => service.submit(f.wallet, airdrop.id, index, f.sign(transaction)),
        /airdrop_batch_pending/,
      );
    }
    assert.equal(f.submitted.length, quote.batches.length);
    assert.equal(new Set(f.submitted).size, f.submitted.length);
    await assert.rejects(
      () => service.prepare(f.wallet, airdrop.id, 0),
      /airdrop_batch_pending/,
    );
    f.settleAll("ok");
    const done = await service.latest(f.wallet);
    assert.equal(done?.status, "completed");
    assert.ok(done.batches.every(({ state }) => state === "finalized"));
  },
);

test(
  "the SOL check keeps the sender rent-exempt",
  { skip },
  async (t) => {
    const pool = await isolatedDatabase(t);
    await runMigrations(pool);
    const f = fixture(1);
    const service = createAirdropService(pool, f.connection);
    const quote = await service.quote(f.wallet, { ...f.input });
    const cost = quote.accountRent + quote.transactionFee;
    f.setBalance(cost + quote.reserveLamports - 1);
    await assert.rejects(
      () => service.create(f.wallet, { ...f.input, maxLamports: cost }),
      /insufficient_airdrop_sol/,
    );
    f.setBalance(cost + quote.reserveLamports);
    assert.equal(
      (await service.create(f.wallet, { ...f.input, maxLamports: cost }))
        .status,
      "active",
    );
  },
);

test(
  "concurrent signed submissions reserve one identity and finalized failure allows only its batch to be renewed",
  { skip },
  async (t) => {
    const pool = await isolatedDatabase(t);
    const { f, service, airdrop } = await started(pool, 1);
    const [prepared] = (await service.prepare(f.wallet, airdrop.id, 0))
      .transactions;
    const signed = f.sign(prepared.transaction);
    const outcomes = await Promise.allSettled([
      service.submit(f.wallet, airdrop.id, 0, signed),
      service.submit(f.wallet, airdrop.id, 0, signed),
    ]);
    assert.equal(
      outcomes.filter(({ status }) => status === "fulfilled").length,
      1,
    );
    assert.equal(f.submitted.length, 1);
    f.settleAll("failed");
    const failed = await service.latest(f.wallet);
    assert.equal(failed?.batches[0].state, "ready");
    assert.equal(failed.receipts[0].status, "failed");
    await assert.rejects(
      () => service.prepare(f.wallet, airdrop.id, 0),
      /airdrop_blockhash_expired/,
    );
    f.renewBlockhash();
    assert.equal(
      (await service.prepare(f.wallet, airdrop.id, 0)).transactions.length,
      1,
    );
  },
);

test(
  "the browser airdrop endpoints require the frontend origin and a wallet session",
  { skip },
  async (t) => {
    const pool = await isolatedDatabase(t);
    await runMigrations(pool);
    const f = fixture(1);
    const origin = "https://feeos.test";
    const token = "b".repeat(32);
    const auth = {
      origin,
      async getSession(value: string) {
        return value === token
          ? { wallet: f.wallet, expiresAt: new Date() }
          : null;
      },
    } as Parameters<typeof createPilotRoutes>[0];
    const handler = createPilotRoutes(
      auth,
      {} as Parameters<typeof createPilotRoutes>[1],
      operatorAuth("a".repeat(32)),
      undefined,
      undefined,
      false,
      undefined,
      createAirdropService(pool, f.connection),
    );
    const server = createServer((request, response) => {
      void handler(request, response).catch((cause) =>
        sendError(response, cause),
      );
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(
      () =>
        new Promise<void>((done, reject) =>
          server.close((error) => (error ? reject(error) : done())),
        ),
    );
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const endpoint = `http://127.0.0.1:${address.port}/v1/airdrops`;
    const cookie = `__Host-feeos_session=${token}`;
    const request = (path = "", data?: object) =>
      fetch(endpoint + path, {
        method: data ? "POST" : "GET",
        headers: {
          origin,
          cookie,
          ...(data ? { "content-type": "application/json" } : {}),
        },
        body: data ? JSON.stringify(data) : undefined,
      });

    assert.equal((await fetch(endpoint)).status, 403);
    assert.equal((await fetch(endpoint, { headers: { origin } })).status, 401);
    assert.deepEqual(await (await request()).json(), { airdrop: null });
    const bad = await request("/quote", {
      ...f.input,
      recipients: [...f.input.recipients, "nope"],
    });
    assert.deepEqual(await bad.json(), { error: "invalid_airdrop_recipient:1" });
    const response = await request("/quote", f.input);
    assert.equal(response.status, 200);
    const quote = (await response.json()) as {
      transactionFee: number;
      accountRent: number;
    };
    const created = await request("", {
      ...f.input,
      maxLamports: quote.accountRent + quote.transactionFee,
    });
    assert.equal(created.status, 201);
    const { id } = (await created.json()) as { id: string };
    const prepared = await request(`/${id}/batches/0/prepare`, {});
    assert.equal(prepared.status, 200);
    const {
      transactions: [{ transaction }],
    } = (await prepared.json()) as {
      transactions: { index: number; transaction: string }[];
    };
    assert.equal(
      (
        await request(`/${id}/batches/0/submit`, {
          transaction: f.sign(transaction),
        })
      ).status,
      200,
    );
    assert.equal((await request(`/${id}/rebroadcast`, {})).status, 200);
    assert.equal((await request(`/${id}/stop`, {})).status, 409);
    f.settleAll("ok");
    const latest = (await (await request()).json()) as {
      airdrop: { status: string };
    };
    assert.equal(latest.airdrop.status, "completed");
  },
);
