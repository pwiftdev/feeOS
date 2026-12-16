import assert from "node:assert/strict";
import { test } from "node:test";
import { isStaleRpc, retryStaleRpc } from "../src/solana/retry.ts";

test("stale RPC reads are retried, other errors are not", async () => {
  let calls = 0;
  const value = await retryStaleRpc(async () => {
    if (++calls < 3) throw new Error("failed to simulate transaction: Minimum context slot has not been reached");
    return "ok";
  }, 5, 1);
  assert.equal(value, "ok");
  assert.equal(calls, 3);

  calls = 0;
  await assert.rejects(retryStaleRpc(async () => { calls++; throw new Error("insufficient funds"); }, 5, 1), /insufficient/);
  assert.equal(calls, 1);

  calls = 0;
  await assert.rejects(retryStaleRpc(async () => { calls++; throw Object.assign(new Error("x"), { code: -32016 }); }, 3, 1));
  assert.equal(calls, 3);
  assert.equal(isStaleRpc(new Error("Node is behind by 12 slots")), true);
});
