import assert from "node:assert/strict";
import test from "node:test";
import {
  AccountLayout,
  AccountState,
  TOKEN_2022_PROGRAM_ID,
} from "@solana/spl-token";
import {
  type Connection,
  Keypair,
  PublicKey,
  SystemProgram,
} from "@solana/web3.js";
import {
  allocateHolderRewards,
  holderBalances,
  MAX_REWARD_HOLDERS,
  planHolderRewards,
} from "../src/router/holder-rewards.ts";
import { LegError, parseLegs } from "../src/router/legs.ts";

const wallet = () => Keypair.generate().publicKey;
const mint = wallet();
const creator = wallet();
const program = TOKEN_2022_PROGRAM_ID;
const [vault] = PublicKey.findProgramAddressSync(
  [Buffer.from("pool")],
  program,
);

function account(
  owner: PublicKey,
  amount: bigint,
  accountMint = mint,
  state = AccountState.Initialized,
) {
  const data = Buffer.alloc(AccountLayout.span);
  AccountLayout.encode(
    {
      mint: accountMint,
      owner,
      amount,
      delegateOption: 0,
      delegate: PublicKey.default,
      state,
      isNativeOption: 0,
      isNative: 0n,
      delegatedAmount: 0n,
      closeAuthorityOption: 0,
      closeAuthority: PublicKey.default,
    },
    data,
  );
  return {
    pubkey: wallet(),
    account: { owner: program, data, executable: false, lamports: 1 },
  };
}

function withCode(code: string) {
  return (error: unknown) => error instanceof LegError && error.code === code;
}

test("holder rewards is a single percentage destination", () => {
  const reward = { type: "holder_rewards", bps: 2500 };
  assert.deepEqual(parseLegs([reward], creator.toBase58()), [reward]);
  assert.throws(
    () => parseLegs([reward, reward], creator.toBase58()),
    withCode("duplicate_recipient"),
  );
});

test("aggregates accounts per owner and excludes the creator, pool, zero balances and burn address", () => {
  const a = wallet();
  const b = wallet();
  const burn = new PublicKey("1nc1nerator11111111111111111111111111111111");
  const balances = holderBalances(
    [
      account(a, 2n),
      account(vault, 100n),
      account(a, 4n, mint, AccountState.Frozen),
      account(creator, 100n),
      account(b, 3n),
      account(wallet(), 0n),
      account(burn, 100n),
    ],
    mint,
    program,
    [creator],
  );
  assert.deepEqual(
    balances,
    new Map([
      [a.toBase58(), 6n],
      [b.toBase58(), 3n],
    ]),
  );
  const payouts = allocateHolderRewards(balances, 10_000_001n, 1_000_000n);
  assert.deepEqual(
    new Map(payouts.map(({ wallet, lamports }) => [wallet, lamports])),
    new Map([
      [a.toBase58(), 6_666_667n],
      [b.toBase58(), 3_333_334n],
    ]),
  );
  assert.deepEqual(
    allocateHolderRewards(
      new Map([...balances].reverse()),
      10_000_001n,
      1_000_000n,
    ),
    payouts,
  );
  // b's 666,667 share is below the minimum, so b is dropped and a receives the whole budget.
  assert.deepEqual(allocateHolderRewards(balances, 2_000_001n, 1_000_000n), [
    { wallet: a.toBase58(), lamports: 2_000_001n },
  ]);
  const total = payouts.reduce((sum, { lamports }) => sum + lamports, 0n);
  assert.equal(total, 10_000_001n);
});

test("rejects duplicated, malformed and cross-mint token-account snapshots", () => {
  const entry = account(wallet(), 1n);
  for (const snapshot of [
    [entry, entry],
    [account(wallet(), 1n, wallet())],
    [
      {
        ...entry,
        account: { ...entry.account, data: entry.account.data.subarray(0, -1) },
      },
    ],
    [
      {
        ...entry,
        account: { ...entry.account, owner: SystemProgram.programId },
      },
    ],
  ]) {
    assert.throws(
      () => holderBalances(snapshot, mint, program, []),
      withCode("invalid_holder_snapshot"),
    );
  }
});

test("uses a finalized, mint-filtered snapshot and excludes on-curve program accounts", async () => {
  const a = wallet();
  const b = wallet();
  const mock = {
    async getProgramAccounts(key: PublicKey, config: unknown) {
      assert(key.equals(program));
      assert.deepEqual(config, {
        commitment: "finalized",
        minContextSlot: 40,
        withContext: true,
        filters: [{ memcmp: { offset: 0, bytes: mint.toBase58() } }],
        dataSlice: { offset: 0, length: AccountLayout.span },
      });
      return {
        context: { slot: 42 },
        value: [account(a, 3n), account(b, 99n)],
      };
    },
    async getMultipleAccountsInfoAndContext(
      keys: PublicKey[],
      config: unknown,
    ) {
      assert.deepEqual(config, { commitment: "finalized", minContextSlot: 42 });
      assert.deepEqual(keys, [b, a]); // largest holder first
      return {
        context: { slot: 42 },
        value: [
          { owner: program, data: Buffer.alloc(0), executable: false },
          null,
        ],
      };
    },
    async getMinimumBalanceForRentExemption(size: number, commitment: string) {
      assert.equal(size, 0);
      assert.equal(commitment, "finalized");
      return 900_000;
    },
  };
  assert.deepEqual(
    await planHolderRewards(
      mock as unknown as Connection,
      mint,
      program,
      [creator],
      2_000_000n,
      40,
    ),
    {
      slot: 42,
      payouts: [{ wallet: a.toBase58(), lamports: 2_000_000n }],
      ranked: [[a.toBase58(), 3n]],
      minimum: 1_000_000n,
    },
  );
  await assert.rejects(
    planHolderRewards(
      mock as unknown as Connection,
      mint,
      program,
      [],
      900_000n,
      40,
    ),
    withCode("no_holder_rewards"),
  );
});

test("pays only the largest holders, so dust wallets cannot block rewards", async () => {
  const whales = Array.from({ length: MAX_REWARD_HOLDERS }, (_, i) => [wallet(), BigInt(1_000_000 + i)] as const);
  const dust = Array.from({ length: 40 }, () => wallet());
  const mock = {
    async getProgramAccounts() {
      return {
        context: { slot: 41 },
        value: [...dust.map((d) => account(d, 1n)), ...whales.map(([w, b]) => account(w, b))],
      };
    },
    async getMultipleAccountsInfoAndContext(keys: PublicKey[]) {
      return { context: { slot: 41 }, value: keys.map(() => null) };
    },
    async getMinimumBalanceForRentExemption() {
      return 890_880;
    },
  };
  const result = await planHolderRewards(mock as unknown as Connection, mint, program, [creator], 120_000_000n, 40);
  const paid = new Set(result.payouts.map(({ wallet }) => wallet));
  assert.equal(paid.size, MAX_REWARD_HOLDERS);
  for (const [w] of whales) assert(paid.has(w.toBase58()));
  assert.equal(result.payouts.reduce((sum, { lamports }) => sum + lamports, 0n), 120_000_000n);
});

test("rejects older snapshots rather than running with stale balances", async () => {
  const mock = {
    async getProgramAccounts() {
      return { context: { slot: 39 }, value: [account(wallet(), 1n)] };
    },
  };
  await assert.rejects(
    planHolderRewards(
      mock as unknown as Connection,
      mint,
      program,
      [],
      20_000_000n,
      40,
    ),
    withCode("invalid_holder_snapshot"),
  );
});
