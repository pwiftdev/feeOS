import assert from "node:assert/strict";
import test from "node:test";
import { Keypair } from "@solana/web3.js";
import { allocate, LegError, parseLegs } from "../src/router/legs.ts";

const owner = Keypair.generate().publicKey.toBase58();
const a = Keypair.generate().publicKey.toBase58();
const b = Keypair.generate().publicKey.toBase58();

test("parses a mixed flow and keeps the unassigned share", () => {
  const legs = parseLegs(
    [
      { type: "wallet", label: " Team  wallet ", address: a, bps: 2000 },
      { type: "buyback_burn", bps: 2000 },
      { type: "usdc", label: "Treasury", address: b, bps: 2000 },
      { type: "liquidity", bps: 3000 },
    ],
    owner,
  );
  assert.equal(legs.length, 4);
  assert.deepEqual(legs[0], { type: "wallet", label: "Team wallet", address: a, bps: 2000 });
  const out = allocate(1_000_000_000n, legs);
  assert.deepEqual(
    out.map((x) => x.lamports),
    [200_000_000n, 200_000_000n, 200_000_000n, 300_000_000n, 100_000_000n],
  );
  assert.equal(out.reduce((sum, x) => sum + x.lamports, 0n), 1_000_000_000n);
});

test("rejects invalid flows", () => {
  const bad = (legs: unknown, code: string) =>
    assert.throws(() => parseLegs(legs, owner), (e: unknown) => e instanceof LegError && e.code === code);
  bad([], "invalid_legs");
  bad([{ type: "wallet", label: "x", address: a, bps: 6000 }, { type: "wallet", label: "y", address: b, bps: 5000 }], "invalid_share");
  bad([{ type: "wallet", label: "x", address: a, bps: 0 }], "invalid_share");
  bad([{ type: "wallet", label: "x", address: "notanaddress", bps: 10 }], "invalid_recipient");
  bad([{ type: "wallet", label: "me", address: owner, bps: 10 }], "invalid_recipient");
  bad([{ type: "wallet", label: "x", address: a, bps: 10 }, { type: "wallet", label: "y", address: a, bps: 10 }], "duplicate_recipient");
  bad([{ type: "buyback_burn", bps: 10 }, { type: "buyback_burn", bps: 10 }], "duplicate_recipient");
  bad([{ type: "wallet", label: "", address: a, bps: 10 }], "invalid_label");
  bad([{ type: "stream", bps: 10 }], "invalid_legs");
});

test("rounds down per leg and skips legs below their minimum", () => {
  const legs = parseLegs(
    [
      { type: "wallet", label: "a", address: a, bps: 3333 },
      { type: "usdc", label: "b", address: b, bps: 3333 },
    ],
    owner,
  );
  const out = allocate(20_000_001n, legs);
  assert.equal(out[0].lamports, 6_666_000n);
  assert.equal(out[1].skipped, true, "a 0.0067 SOL swap is below the 0.01 SOL minimum");
  assert.equal(out[1].lamports, 0n);
  assert.equal(out.at(-1)!.lamports, 20_000_001n - 6_666_000n);
});
