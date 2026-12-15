import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const script = fileURLToPath(
  new URL("../scripts/fee-strategy.ts", import.meta.url),
);

function run(...args: string[]) {
  const env = {
    ...process.env,
    FEEOS_FIRST_PARTY_MINT: undefined,
    FEEOS_FIRST_PARTY_TREASURY: undefined,
    FEEOS_FIRST_PARTY_POOL: undefined,
    FEEOS_SOLANA_RPC_URL: "https://unreachable.invalid/feeos-demo-fixture",
  };
  return spawnSync(process.execPath, ["--no-addons", script, ...args], {
    encoding: "utf8",
    env,
    timeout: 5000,
  });
}

test("$FEE demo is explicitly labeled and runs without a mint, wallet, pool or RPC", () => {
  const result = run("demo", "15");
  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout);
  assert.equal(output.mode, "demo");
  assert.equal(output.phase, "demo");
  assert.equal(output.pool.status, "fixture");
  assert.equal(output.allocation.totalBaseUnits, "15");
  assert.equal(output.allocation.legs.buybackBurn.quoteBudgetBaseUnits, "3");
  assert.equal(output.allocation.legs.treasury.quoteBudgetBaseUnits, "3");
  assert.equal(output.allocation.legs.liquidity.quoteBudgetBaseUnits, "9");
  assert.equal(
    output.allocation.legs.liquidity.minQuoteRemainingBaseUnits,
    "5",
  );
  assert.equal(
    output.allocation.legs.liquidity.maxQuoteForFeeAcquisitionBaseUnits,
    "4",
  );
});

test("$FEE mainnet preview fails before RPC when first-party settings are absent", () => {
  const result = run("preview", "0.001");
  assert.equal(result.status, 1, result.stderr);
  assert.match(
    result.stderr,
    /Set FEEOS_FIRST_PARTY_MINT and FEEOS_FIRST_PARTY_TREASURY/,
  );
  assert.equal(result.stdout, "");
});

test("$FEE strategy CLI rejects extra arguments and decimal demo amounts", () => {
  const extra = run("demo", "15", "unexpected");
  assert.equal(extra.status, 1, extra.stderr);
  assert.match(extra.stderr, /preview <decimal fee amount>/);
  const decimal = run("demo", "1.5");
  assert.equal(decimal.status, 1, decimal.stderr);
  assert.match(decimal.stderr, /amount exceeds the asset precision/);
});
