import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import BN from "bn.js";
import {
  bondingCurvePda,
  creatorVaultPda,
  feeSharingConfigPda,
  getPumpAmmProgram,
  getPumpFeeProgram,
  getPumpProgram,
  PUMP_AMM_PROGRAM_ID,
  PUMP_FEE_PROGRAM_ID,
  PUMP_PROGRAM_ID,
} from "@pump-fun/pump-sdk";
import {
  canonicalPumpPoolPda,
  lpMintAta,
  lpMintPda,
  poolPda,
  pumpPoolAuthorityPda,
  OFFLINE_PUMP_AMM_PROGRAM,
  OnlinePumpAmmSdk,
  PUMP_AMM_SDK,
} from "@pump-fun/pump-swap-sdk";
import {
  AccountLayout,
  AccountState,
  type RawAccount,
  createBurnInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
  MintLayout,
  NATIVE_MINT,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import {
  Connection,
  Keypair,
  PublicKey,
  TransactionMessage,
  VersionedTransaction,
  type AccountInfo,
  type TransactionInstruction,
  type VersionedTransactionResponse,
} from "@solana/web3.js";
import { planPumpFeeClaim, planPumpFeeSetup } from "../src/pump/fees.ts";
import {
  planExistingLpBurn,
  planLiquidityDeposit,
  sizeLiquidityDeposit,
} from "../src/pump/liquidity.ts";
import { verifyLpBurn } from "../src/pump/lp-receipt.ts";
import {
  inspectPumpProject,
  requireProjectWallet,
} from "../src/pump/project.ts";
import {
  readPumpFeeReceipt,
  verifyLiquidityDeposit,
} from "../src/pump/receipts.ts";

const mint = Keypair.generate().publicKey;
const creator = Keypair.generate().publicKey;
const wallet = Keypair.generate().publicKey;
const sharing = feeSharingConfigPda(mint);
const zero = new BN(0);
const usdc = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const custom = Keypair.generate().publicKey;
const solAsset = { mint: NATIVE_MINT, tokenProgram: TOKEN_PROGRAM_ID };
const blockhash = Keypair.generate().publicKey.toBase58();
const account = (owner: PublicKey, data: Buffer) => ({
  owner,
  data,
  executable: false,
  lamports: 1,
});

function rawTokenAccount(
  mint: PublicKey,
  owner: PublicKey,
  amount: bigint,
): RawAccount {
  return {
    mint,
    owner,
    amount,
    delegateOption: 0,
    delegate: PublicKey.default,
    state: AccountState.Initialized,
    isNativeOption: 0,
    isNative: 0n,
    delegatedAmount: 0n,
    closeAuthorityOption: 0,
    closeAuthority: PublicKey.default,
  };
}

function tokenAccount(
  mint: PublicKey,
  owner: PublicKey,
  amount: bigint,
  program: PublicKey,
) {
  const data = Buffer.alloc(AccountLayout.span);
  AccountLayout.encode(rawTokenAccount(mint, owner, amount), data);
  return account(program, data);
}

async function poolAccount(
  index: number,
  owner: PublicKey,
  base: PublicKey,
  quote: PublicKey,
) {
  const address = poolPda(index, owner, base, quote);
  const data = await OFFLINE_PUMP_AMM_PROGRAM.coder.accounts.encode("pool", {
    poolBump: 0,
    index,
    creator: owner,
    baseMint: base,
    quoteMint: quote,
    lpMint: lpMintPda(address),
    poolBaseTokenAccount: wallet,
    poolQuoteTokenAccount: wallet,
    lpSupply: zero,
    coinCreator: sharing,
    isMayhemMode: false,
    isCashbackCoin: false,
    virtualQuoteReserves: zero,
    creatorFeeBps: zero,
    canEditCreatorFee: false,
    isHolderReward: false,
    protocolFees: zero,
    creatorFees: zero,
  });
  return account(PUMP_AMM_PROGRAM_ID, data);
}

async function pumpFixture(
  options: {
    configured?: boolean;
    locked?: boolean;
    complete?: boolean;
    special?: boolean;
    quote?: PublicKey;
    quoteProgram?: PublicKey;
    graduated?: boolean;
  } = {},
) {
  const connection = new Connection("http://127.0.0.1:8899");
  const mintBytes = Buffer.alloc(MintLayout.span);
  MintLayout.encode(
    {
      mintAuthorityOption: 0,
      mintAuthority: PublicKey.default,
      supply: 10n,
      decimals: 6,
      isInitialized: true,
      freezeAuthorityOption: 0,
      freezeAuthority: PublicKey.default,
    },
    mintBytes,
  );
  const curve = await getPumpProgram(connection).coder.accounts.encode(
    "bondingCurve",
    {
      virtualTokenReserves: zero,
      virtualQuoteReserves: zero,
      realTokenReserves: zero,
      realQuoteReserves: zero,
      tokenTotalSupply: zero,
      complete: !!options.complete || !!options.graduated,
      creator: options.configured ? sharing : creator,
      isMayhemMode: false,
      isCashbackCoin: false,
      quoteMint: options.quote ?? PublicKey.default,
      creatorFeeBps: zero,
      canEditCreatorFee: false,
      isHolderReward: !!options.special,
      creatorFee: zero,
      protocolFees: zero,
      depth: 0,
      initialVirtualQuoteReserves: zero,
      postCompleteBaseOut: zero,
      postCompleteQuoteIn: zero,
    },
  );
  const config = options.configured
    ? await getPumpFeeProgram(connection).coder.accounts.encode(
        "sharingConfig",
        {
          bump: 0,
          version: 1,
          status: { active: {} },
          mint,
          admin: creator,
          adminRevoked: !!options.locked,
          shareholders: [
            { address: options.locked ? wallet : creator, shareBps: 10_000 },
          ],
        },
      )
    : null;
  const quote = options.quote ?? NATIVE_MINT;
  const pool = canonicalPumpPoolPda(mint, quote);
  const accounts = new Map<string, AccountInfo<Buffer> | null>([
    [mint.toBase58(), account(TOKEN_PROGRAM_ID, mintBytes)],
    [bondingCurvePda(mint).toBase58(), account(PUMP_PROGRAM_ID, curve)],
    [sharing.toBase58(), config && account(PUMP_FEE_PROGRAM_ID, config)],
    [
      pool.toBase58(),
      options.graduated
        ? await poolAccount(0, pumpPoolAuthorityPda(mint), mint, quote)
        : null,
    ],
    [
      quote.toBase58(),
      account(options.quoteProgram ?? TOKEN_PROGRAM_ID, mintBytes),
    ],
  ]);
  const get = (key: PublicKey) => accounts.get(key.toBase58()) ?? null;
  connection.getMultipleAccountsInfoAndContext = async (keys, config) => {
    assert.equal(
      typeof config === "string" ? config : config?.commitment,
      "finalized",
    );
    return { context: { slot: 1 }, value: keys.map(get) };
  };
  connection.getMultipleAccountsInfo = async (keys) => keys.map(get);
  connection.getAccountInfoAndContext = async (key) => ({
    context: { slot: 1 },
    value: get(key),
  });
  connection.getAccountInfo = async (key) => get(key);
  connection.getLatestBlockhash = async () => ({
    blockhash,
    lastValidBlockHeight: 50,
  });
  connection.simulateTransaction = async () => ({
    context: { slot: 1 },
    value: { err: null, logs: [] },
  });
  return { connection, accounts };
}

test("inspects canonical SOL accounts and verifies exactly one locked project wallet", async () => {
  const { connection, accounts } = await pumpFixture({
    configured: true,
    locked: true,
  });
  const project = await inspectPumpProject(connection, mint);
  assert.equal(project.phase, "bonding");
  requireProjectWallet(project, wallet);
  assert.throws(() => requireProjectWallet(project, creator), /revenue wallet/);
  accounts.set(
    bondingCurvePda(mint).toBase58(),
    account(TOKEN_PROGRAM_ID, Buffer.alloc(1)),
  );
  await assert.rejects(
    inspectPumpProject(connection, mint),
    /verified Pump.fun/,
  );
});

test("fee setup only builds an unsigned lock for the verified creator and wallet", async () => {
  const pending = await pumpFixture();
  const created = await planPumpFeeSetup(
    pending.connection,
    mint,
    creator,
    wallet,
    "create",
  );
  assert.equal(created.irreversible, false);
  assert.equal(created.projectWallet, null);
  const editable = await pumpFixture({ configured: true });
  await assert.rejects(
    planPumpFeeSetup(editable.connection, mint, wallet, creator, "lock"),
    /editable fee share/,
  );
  const locked = await planPumpFeeSetup(
    editable.connection,
    mint,
    creator,
    wallet,
    "lock",
  );
  assert.equal(locked.irreversible, true);
  assert.equal(locked.projectWallet, wallet.toBase58());
  const tx = VersionedTransaction.deserialize(
    Buffer.from(locked.unsignedTransactionBase64, "base64"),
  );
  assert(tx.message.staticAccountKeys[0].equals(creator));
  const ix = tx.message.compiledInstructions.find(({ programIdIndex }) =>
    tx.message.staticAccountKeys[programIdIndex].equals(PUMP_FEE_PROGRAM_ID),
  );
  assert(ix);
  const expected = getPumpFeeProgram(
    editable.connection,
  ).coder.instruction.encode("updateFeeSharesV2", {
    shareholders: [{ address: wallet, shareBps: 10_000 }],
  });
  assert.deepEqual(Buffer.from(ix.data), expected);
  assert(
    tx.signatures.every((signature) => signature.every((byte) => byte === 0)),
  );
});

test("claim planner uses the SOL distribution instruction and rejects a different fee wallet", async () => {
  const configured = await pumpFixture({ configured: true, locked: true });
  await assert.rejects(
    planPumpFeeClaim(configured.connection, mint, creator, wallet),
    /revenue wallet/,
  );
  const claim = await planPumpFeeClaim(
    configured.connection,
    mint,
    wallet,
    creator,
  );
  const tx = VersionedTransaction.deserialize(
    Buffer.from(claim.unsignedTransactionBase64, "base64"),
  );
  const ix = tx.message.compiledInstructions.find(({ programIdIndex }) =>
    tx.message.staticAccountKeys[programIdIndex].equals(PUMP_PROGRAM_ID),
  );
  assert(ix);
  assert.deepEqual(
    Buffer.from(ix.data),
    getPumpProgram(configured.connection).coder.instruction.encode(
      "distributeCreatorFees",
      {},
    ),
  );
  assert(tx.message.staticAccountKeys.some((key) => key.equals(wallet)));
});

test("ineligible programs, locked setups and migrating mints fail before building a setup", async () => {
  const special = await pumpFixture({ special: true });
  const migrating = await pumpFixture({ complete: true });
  const locked = await pumpFixture({ configured: true, locked: true });
  await assert.rejects(
    inspectPumpProject(special.connection, mint),
    /standard Pump.fun creator-fee/,
  );
  await assert.rejects(
    planPumpFeeSetup(migrating.connection, mint, creator, wallet, "create"),
    /migrating/,
  );
  await assert.rejects(
    planPumpFeeSetup(locked.connection, mint, creator, wallet, "lock"),
    /editable fee share/,
  );
});

test("liquidity sizing keeps both token limits after slippage and avoids dust", () => {
  const pool = { base: 50_000n, quote: 100_000n, supply: 5_000n };
  const size = sizeLiquidityDeposit(
    { maxBase: 250n, maxQuote: 800n, slippageBps: 500 },
    pool,
  );
  assert.deepEqual(size, { lpOut: 23n, maxBase: 241n, maxQuote: 483n });
  assert.equal(
    sizeLiquidityDeposit({ maxBase: 1n, maxQuote: 1n, slippageBps: 0 }, pool),
    null,
  );
  assert.throws(
    () =>
      sizeLiquidityDeposit(
        { maxBase: -1n, maxQuote: 800n, slippageBps: 0 },
        pool,
      ),
    /invalid liquidity/i,
  );
});

function receipt(
  instructions: TransactionInstruction[],
  logMessages: string[] = [],
): VersionedTransactionResponse {
  const message = new TransactionMessage({
    payerKey: wallet,
    recentBlockhash: blockhash,
    instructions,
  }).compileToV0Message();
  return {
    slot: 1,
    transaction: { signatures: [], message },
    meta: { err: null, fee: 0, preBalances: [], postBalances: [], logMessages },
  };
}

const pool = Keypair.generate().publicKey;
const lpMint = lpMintPda(pool);
const lpBurn = (amount: bigint) =>
  createBurnInstruction(
    lpMintAta(lpMint, wallet),
    lpMint,
    wallet,
    amount,
    [],
    TOKEN_2022_PROGRAM_ID,
  );

test("a burn receipt must match the canonical Token-2022 mint, wallet and exact amount", () => {
  const plan = { pool: pool.toBase58(), owner: wallet.toBase58(), amount: 3n };
  assert.equal(verifyLpBurn(receipt([lpBurn(3n)]), plan), 3n);
  assert.throws(() => verifyLpBurn(receipt([lpBurn(4n)]), plan), /journaled/);
  assert.throws(
    () => verifyLpBurn(receipt([lpBurn(3n), lpBurn(3n)]), plan),
    /journaled/,
  );
  assert.throws(
    () =>
      verifyLpBurn(receipt([lpBurn(3n)]), {
        ...plan,
        owner: creator.toBase58(),
      }),
    /journaled/,
  );
});

function logs(
  program: PublicKey,
  name: string,
  body: Buffer,
  emitter = program,
) {
  const data = Buffer.concat([
    createHash("sha256").update(`event:${name}`).digest().subarray(0, 8),
    body,
  ]);
  return [
    `Program ${emitter} invoke [1]`,
    `Program data: ${data.toString("base64")}`,
    `Program ${emitter} success`,
  ];
}

test("Fee receipts only credit the registered mint and wallet from the Pump program", () => {
  const c = new Connection("http://127.0.0.1:8899");
  const fields = {
    timestamp: zero,
    mint,
    bondingCurve: Keypair.generate().publicKey,
    sharingConfig: sharing,
    admin: creator,
    shareholders: [{ address: wallet, shareBps: 10_000 }],
    distributed: new BN(417),
    quoteMint: NATIVE_MINT,
  };
  const data = getPumpProgram(c).coder.types.encode(
    "distributeCreatorFeesEvent",
    fields,
  );
  const withLog = (emitter: PublicKey) =>
    receipt(
      [],
      logs(PUMP_PROGRAM_ID, "DistributeCreatorFeesEvent", data, emitter),
    );
  assert.equal(
    readPumpFeeReceipt(withLog(PUMP_PROGRAM_ID), mint, wallet, solAsset),
    417n,
  );
  const legacy = receipt(
    [],
    logs(PUMP_PROGRAM_ID, "DistributeCreatorFeesEvent", data.subarray(0, -32)),
  );
  assert.equal(readPumpFeeReceipt(legacy, mint, wallet, solAsset), 417n);
  assert.equal(
    readPumpFeeReceipt(withLog(TOKEN_PROGRAM_ID), mint, wallet, solAsset),
    0n,
  );
  assert.equal(
    readPumpFeeReceipt(withLog(PUMP_PROGRAM_ID), mint, creator, solAsset),
    0n,
  );
});

test("deposit-and-burn receipts must prove both the capped deposit and matching burn", () => {
  const c = new Connection("http://127.0.0.1:8899");
  const data = getPumpAmmProgram(c).coder.types.encode("depositEvent", {
    timestamp: zero,
    lpTokenAmountOut: new BN(3),
    maxBaseAmountIn: new BN(10),
    maxQuoteAmountIn: new BN(15),
    userBaseTokenReserves: zero,
    userQuoteTokenReserves: zero,
    poolBaseTokenReserves: zero,
    poolQuoteTokenReserves: zero,
    baseAmountIn: new BN(9),
    quoteAmountIn: new BN(14),
    lpMintSupply: zero,
    pool,
    user: wallet,
    userBaseTokenAccount: wallet,
    userQuoteTokenAccount: wallet,
    userPoolTokenAccount: lpMintAta(lpMint, wallet),
    quoteTransferFee: new BN(1),
  });
  const events = logs(PUMP_AMM_PROGRAM_ID, "DepositEvent", data);
  const plan = {
    kind: "deposit-and-burn",
    pool: pool.toBase58(),
    owner: wallet.toBase58(),
    lpOut: 3n,
    maxBase: 10n,
    maxQuote: 15n,
  } as const;
  assert.deepEqual(
    verifyLiquidityDeposit(receipt([lpBurn(3n)], events), plan),
    { base: 9n, quote: 15n, lp: 3n },
  );
  assert.throws(
    () => verifyLiquidityDeposit(receipt([], events), plan),
    /LP burn/,
  );
  assert.throws(
    () =>
      verifyLiquidityDeposit(receipt([lpBurn(3n)], events), {
        ...plan,
        maxQuote: 14n,
      }),
    /journaled limits/,
  );
});

test("discovers a canonical USDC pool and verifies the quote mint's owner", async () => {
  const { connection, accounts } = await pumpFixture({
    quote: usdc,
    configured: true,
    locked: true,
    graduated: true,
  });
  const project = await inspectPumpProject(connection, mint);
  assert.equal(project.phase, "pumpswap");
  assert(project.pool.equals(canonicalPumpPoolPda(mint, usdc)));
  assert.deepEqual(project.quote, {
    mint: usdc,
    tokenProgram: TOKEN_PROGRAM_ID,
    decimals: 6,
  });
  accounts.set(usdc.toBase58(), account(PUMP_PROGRAM_ID, Buffer.alloc(1)));
  await assert.rejects(
    inspectPumpProject(connection, mint),
    /verified SPL Token or Token-2022 mint/,
  );
});

test("custom Token-2022 fee setup and claims use the actual mint, program and ATA", async () => {
  const options = {
    quote: custom,
    quoteProgram: TOKEN_2022_PROGRAM_ID,
    configured: true,
  };
  const editable = await pumpFixture(options);
  const setup = await planPumpFeeSetup(
    editable.connection,
    mint,
    creator,
    wallet,
    "lock",
  );
  assert.deepEqual(setup.quote, {
    mint: custom.toBase58(),
    tokenProgram: TOKEN_2022_PROGRAM_ID.toBase58(),
    decimals: 6,
  });
  const configured = await pumpFixture({ ...options, locked: true });
  const claim = await planPumpFeeClaim(
    configured.connection,
    mint,
    wallet,
    creator,
  );
  const tx = VersionedTransaction.deserialize(
    Buffer.from(claim.unsignedTransactionBase64, "base64"),
  );
  const userAta = getAssociatedTokenAddressSync(
    custom,
    wallet,
    false,
    TOKEN_2022_PROGRAM_ID,
  );
  for (const address of [userAta, custom, TOKEN_2022_PROGRAM_ID]) {
    assert(tx.message.staticAccountKeys.some((key) => key.equals(address)));
  }
  assert(
    tx.message.compiledInstructions.some(
      (ix) =>
        tx.message.staticAccountKeys[ix.programIdIndex].equals(
          PUMP_PROGRAM_ID,
        ) &&
        Buffer.from(ix.data).equals(
          getPumpProgram(configured.connection).coder.instruction.encode(
            "distributeCreatorFeesV2",
            { initializeAta: true },
          ),
        ),
    ),
  );
});

test("LP burn accepts a verified explicit pool with the project mint as quote and rejects unrelated or substituted pools", async () => {
  const { connection, accounts } = await pumpFixture({
    configured: true,
    locked: true,
  });
  const selected = poolPda(1, creator, custom, mint);
  accounts.set(
    selected.toBase58(),
    await poolAccount(1, creator, custom, mint),
  );
  const lp = lpMintPda(selected);
  accounts.set(
    lpMintAta(lp, wallet).toBase58(),
    tokenAccount(lp, wallet, 5n, TOKEN_2022_PROGRAM_ID),
  );
  const plan = await planExistingLpBurn(connection, mint, wallet, 3n, selected);
  assert.equal(plan.operation.pool, selected.toBase58());
  assert.equal(plan.operation.quoteMint, mint.toBase58());
  const unrelated = poolPda(1, creator, custom, usdc);
  accounts.set(
    unrelated.toBase58(),
    await poolAccount(1, creator, custom, usdc),
  );
  await assert.rejects(
    planExistingLpBurn(connection, mint, wallet, 3n, unrelated),
    /does not include/,
  );
  accounts.set(
    unrelated.toBase58(),
    await poolAccount(1, creator, custom, mint),
  );
  await assert.rejects(
    planExistingLpBurn(connection, mint, wallet, 3n, unrelated),
    /Invalid PumpSwap pool/,
  );
});

test("liquidity quote caps include transfer fees", () => {
  const size = sizeLiquidityDeposit(
    { maxBase: 1_000n, maxQuote: 500n, slippageBps: 0 },
    { base: 50_000n, quote: 100_000n, supply: 5_000n },
    { basisPoints: 1000, maximumFee: new BN(100) },
  );
  assert.deepEqual(size, { lpOut: 22n, maxBase: 220n, maxQuote: 489n });
});

test("fee receipts distinguish quote mints and credit only the actual Token-2022 net amount", () => {
  const c = new Connection("http://127.0.0.1:8899");
  const data = getPumpProgram(c).coder.types.encode(
    "distributeCreatorFeesEvent",
    {
      timestamp: zero,
      mint,
      bondingCurve: bondingCurvePda(mint),
      sharingConfig: sharing,
      admin: creator,
      shareholders: [{ address: wallet, shareBps: 10_000 }],
      distributed: new BN(100),
      quoteMint: custom,
    },
  );
  const source = getAssociatedTokenAddressSync(
    custom,
    creatorVaultPda(sharing),
    true,
    TOKEN_2022_PROGRAM_ID,
  );
  const destination = getAssociatedTokenAddressSync(
    custom,
    wallet,
    false,
    TOKEN_2022_PROGRAM_ID,
  );
  const transfer = createTransferCheckedInstruction(
    source,
    custom,
    destination,
    creatorVaultPda(sharing),
    100n,
    6,
    [],
    TOKEN_2022_PROGRAM_ID,
  );
  const credit = receipt(
    [transfer],
    logs(PUMP_PROGRAM_ID, "DistributeCreatorFeesEvent", data),
  );
  const accountIndex = credit.transaction.message.staticAccountKeys.findIndex(
    (key) => key.equals(destination),
  );
  const balance = (amount: string) => ({
    accountIndex,
    mint: custom.toBase58(),
    owner: wallet.toBase58(),
    programId: TOKEN_2022_PROGRAM_ID.toBase58(),
    uiTokenAmount: { amount, decimals: 6, uiAmount: null },
  });
  Object.assign(credit.meta!, {
    preTokenBalances: [balance("10")],
    postTokenBalances: [balance("107")],
  });
  assert.equal(readPumpFeeReceipt(credit, mint, wallet, solAsset), 0n);
  const quote = { mint: custom, tokenProgram: TOKEN_2022_PROGRAM_ID };
  assert.equal(readPumpFeeReceipt(credit, mint, wallet, quote), 97n);
  const mixed = receipt(
    [
      transfer,
      createTransferCheckedInstruction(
        wallet,
        custom,
        destination,
        creator,
        10n,
        6,
        [],
        TOKEN_2022_PROGRAM_ID,
      ),
    ],
    logs(PUMP_PROGRAM_ID, "DistributeCreatorFeesEvent", data),
  );
  assert.throws(
    () => readPumpFeeReceipt(mixed, mint, wallet, quote),
    /unrelated changes/,
  );
});

test("explicit custom pool deposits cap inventory using the selected quote token account", async (t) => {
  const { connection, accounts } = await pumpFixture({
    configured: true,
    locked: true,
  });
  const selected = poolPda(1, creator, mint, custom);
  const poolAccountInfo = await poolAccount(1, creator, mint, custom);
  accounts.set(selected.toBase58(), poolAccountInfo);
  const pool = PUMP_AMM_SDK.decodePool(poolAccountInfo);
  const state = {
    poolKey: selected,
    poolAccountInfo,
    pool: { ...pool, lpSupply: new BN(5000) },
    user: wallet,
    userBaseTokenAccount: getAssociatedTokenAddressSync(mint, wallet),
    userQuoteTokenAccount: getAssociatedTokenAddressSync(
      custom,
      wallet,
      false,
      TOKEN_2022_PROGRAM_ID,
    ),
    userPoolTokenAccount: lpMintAta(pool.lpMint, wallet),
    poolBaseTokenAccount: rawTokenAccount(mint, selected, 50_000n),
    poolQuoteTokenAccount: rawTokenAccount(custom, selected, 100_000n),
    baseTokenProgram: TOKEN_PROGRAM_ID,
    quoteTokenProgram: TOKEN_2022_PROGRAM_ID,
    userBaseAccountInfo: tokenAccount(mint, wallet, 1000n, TOKEN_PROGRAM_ID),
    userQuoteAccountInfo: tokenAccount(
      custom,
      wallet,
      500n,
      TOKEN_2022_PROGRAM_ID,
    ),
    userPoolAccountInfo: null,
    quoteTransferFee: { basisPoints: 1000, maximumFee: new BN(100) },
    globalConfig: {} as Awaited<
      ReturnType<OnlinePumpAmmSdk["liquiditySolanaState"]>
    >["globalConfig"],
  };
  t.mock.method(
    OnlinePumpAmmSdk.prototype,
    "liquiditySolanaState",
    async () => state,
  );
  const plan = await planLiquidityDeposit(
    connection,
    mint,
    wallet,
    { maxBase: 1_000n, maxQuote: 5_000n, slippageBps: 0 },
    true,
    selected,
  );
  assert(plan);
  assert.equal(plan.operation.quoteMint, custom.toBase58());
  assert.equal(
    plan.operation.quoteTokenProgram,
    TOKEN_2022_PROGRAM_ID.toBase58(),
  );
  assert.equal(plan.operation.maxQuote, 489n);
  assert.equal(plan.operation.lpOut, 22n);
  const tx = VersionedTransaction.deserialize(
    Buffer.from(plan.unsignedTransactionBase64, "base64"),
  );
  const programs = tx.message.compiledInstructions.map(({ programIdIndex }) =>
    tx.message.staticAccountKeys[programIdIndex].toBase58(),
  );
  assert.deepEqual(programs.slice(-2), [
    PUMP_AMM_PROGRAM_ID.toBase58(),
    TOKEN_2022_PROGRAM_ID.toBase58(),
  ]);
});
