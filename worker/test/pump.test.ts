import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  sign,
} from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import BN from "bn.js";
import bs58 from "bs58";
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
  createBurnCheckedInstruction,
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
import {
  createActivationService,
  walletRecoveryMessage,
} from "../src/activation/service.ts";
import { PostgresActivationStore } from "../src/db/activation.ts";
import { PostgresFeeLedger } from "../src/db/ledger.ts";
import { runMigrations } from "../src/db/migrate.ts";
import { PostgresProjectStore } from "../src/db/projects.ts";
import { feeOperations } from "../src/operations/fees.ts";
import { MAINNET_GENESIS_HASH } from "../src/solana/connection.ts";
import { isolatedDatabase, skipDatabase } from "./support/database.ts";
import { compileWorkflow } from "../src/workflows/index.ts";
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
  verifyPurchase,
} from "../src/pump/receipts.ts";

const mint = Keypair.generate().publicKey;
const creator = Keypair.generate().publicKey;
const recoveryKey = generateKeyPairSync("ed25519");
const wallet = new PublicKey(
  Buffer.from(recoveryKey.publicKey.export({ format: "jwk" }).x!, "base64url"),
);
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
    configVersion?: number;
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
          version: options.configVersion ?? 2,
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
  await assert.rejects(
    inspectPumpProject(connection, mint, project.stateSlot + 1),
    /Pump creator snapshot is stale/,
  );
  accounts.set(
    bondingCurvePda(mint).toBase58(),
    account(TOKEN_PROGRAM_ID, Buffer.alloc(1)),
  );
  await assert.rejects(
    inspectPumpProject(connection, mint),
    /verified Pump.fun/,
  );
});

test("$FEE CLI previews a finalized custom-quote project and a verified explicit pool", async (t) => {
  const { accounts } = await pumpFixture({
    quote: custom,
    quoteProgram: TOKEN_2022_PROGRAM_ID,
    graduated: true,
  });
  const explicit = poolPda(1, creator, custom, mint);
  accounts.set(
    explicit.toBase58(),
    await poolAccount(1, creator, custom, mint),
  );
  function rpcAccount(address: string) {
    const value = accounts.get(address);
    return value
      ? {
          ...value,
          owner: value.owner.toBase58(),
          data: [value.data.toString("base64"), "base64"],
          rentEpoch: 0,
        }
      : null;
  }
  const calls: {
    method: string;
    commitment?: string;
    minContextSlot?: number;
  }[] = [];
  const rpc = createServer((request, response) => {
    const parts: Buffer[] = [];
    request.on("data", (chunk: Buffer) => parts.push(chunk));
    request.on("end", () => {
      const { id, method, params } = JSON.parse(
        Buffer.concat(parts).toString(),
      );
      calls.push({ method, ...params?.[1] });
      const context = { slot: 44 };
      let result: unknown;
      if (method === "getGenesisHash") result = MAINNET_GENESIS_HASH;
      if (method === "getMultipleAccounts")
        result = { context, value: params[0].map(rpcAccount) };
      if (method === "getAccountInfo")
        result = { context, value: rpcAccount(params[0]) };
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
    });
  });
  rpc.listen(0, "127.0.0.1");
  await once(rpc, "listening");
  t.after(
    () =>
      new Promise<void>((resolve, reject) => {
        rpc.close((error) => (error ? reject(error) : resolve()));
      }),
  );
  const listener = rpc.address();
  assert(listener && typeof listener !== "string");
  const path = fileURLToPath(
    new URL("../scripts/fee-strategy.ts", import.meta.url),
  );
  const { stdout } = await promisify(execFile)(
    process.execPath,
    ["--no-addons", path, "preview", "0.001005"],
    {
      timeout: 5000,
      env: {
        ...process.env,
        FEEOS_SOLANA_RPC_URL: `http://127.0.0.1:${listener.port}`,
        FEEOS_FIRST_PARTY_MINT: mint.toBase58(),
        FEEOS_FIRST_PARTY_TREASURY: creator.toBase58(),
        FEEOS_FIRST_PARTY_POOL: explicit.toBase58(),
      },
    },
  );
  const preview = JSON.parse(stdout);
  assert.equal(preview.mode, "mainnet_preview");
  assert.equal(preview.phase, "pumpswap");
  assert.deepEqual(preview.pool, {
    status: "verified",
    address: explicit.toBase58(),
    verifiedSlot: 44,
  });
  assert.equal(preview.allocation.quoteMint, custom.toBase58());
  assert.equal(
    preview.allocation.quoteTokenProgram,
    TOKEN_2022_PROGRAM_ID.toBase58(),
  );
  assert.equal(preview.allocation.totalBaseUnits, "1005");
  assert.equal(preview.allocation.legs.liquidity.quoteBudgetBaseUnits, "603");
  assert.deepEqual(
    calls.map(({ method, commitment, minContextSlot }) => ({
      method,
      commitment,
      minContextSlot,
    })),
    [
      {
        method: "getGenesisHash",
        commitment: undefined,
        minContextSlot: undefined,
      },
      {
        method: "getMultipleAccounts",
        commitment: "finalized",
        minContextSlot: 0,
      },
      {
        method: "getMultipleAccounts",
        commitment: "finalized",
        minContextSlot: 44,
      },
      { method: "getAccountInfo", commitment: "finalized", minContextSlot: 44 },
    ],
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
    /no verified canonical PumpSwap pool/,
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

test(
  "project wallet proof, locked fee route, immutable activation and finalized credit work together",
  { skip: skipDatabase },
  async (t) => {
    const pool = await isolatedDatabase(t);
    await runMigrations(pool);
    const projects = new PostgresProjectStore(pool);
    const activations = new PostgresActivationStore(pool);
    const ledger = new PostgresFeeLedger(pool);
    const editable = await pumpFixture({ configured: true });
    const locked = await pumpFixture({ configured: true, locked: true });
    const mintAddress = mint.toBase58();
    const owner = creator.toBase58();
    const revenueWallet = wallet.toBase58();
    const graph = {
      nodes: [
        {
          id: "pump",
          data: {
            moduleType: "creator_fees",
            enabled: true,
            sourcePlatform: "Pump.fun",
          },
        },
        { id: "vault", data: { moduleType: "vault", enabled: true } },
        {
          id: "split",
          data: {
            moduleType: "split",
            enabled: true,
            outputs: [{ id: "wallet", basisPoints: 10_000 }],
          },
        },
        {
          id: "wallet",
          data: {
            moduleType: "wallet",
            enabled: true,
            address: Keypair.generate().publicKey.toBase58(),
          },
        },
      ],
      edges: [
        { id: "e1", source: "pump", target: "vault" },
        { id: "e2", source: "vault", target: "split" },
        { id: "e3", source: "split", sourceHandle: "wallet", target: "wallet" },
      ],
    };
    async function save(expectedVersion: number) {
      const plan = compileWorkflow(graph, {
        projectMint: mintAddress,
        quoteMint: NATIVE_MINT.toBase58(),
        quoteTokenProgram: TOKEN_PROGRAM_ID.toBase58(),
        quoteDecimals: 9,
      });
      return projects.saveDraft({
        mint: mintAddress,
        ownerWallet: owner,
        expectedVersion,
        graph,
        compiledPlan: plan,
        compiledHash: plan.planHash,
      });
    }
    function service(connection: Connection) {
      return createActivationService(projects, activations, connection);
    }
    await projects.submitApplication({
      mint: mintAddress,
      ownerWallet: owner,
      quoteMint: NATIVE_MINT.toBase58(),
      quoteTokenProgram: TOKEN_PROGRAM_ID.toBase58(),
      quoteDecimals: 9,
      observedSlot: 1,
    });
    const message = walletRecoveryMessage(mintAddress, owner, revenueWallet);
    const proof = bs58.encode(
      sign(null, Buffer.from(message), recoveryKey.privateKey),
    );
    await assert.rejects(
      service(editable.connection).register(mintAddress, wallet, proof),
      /project_not_approved/,
    );
    await projects.reviewProject({
      mint: mintAddress,
      decision: "approved",
      observedSlot: 1,
    });
    await assert.rejects(
      service(editable.connection).register(mintAddress, wallet, "invalid"),
      /invalid_revenue_wallet_proof/,
    );
    const deployed = service(locked.connection);
    const preparing = service(editable.connection);
    assert.deepEqual(await preparing.register(mintAddress, wallet, proof), {
      revenueWallet,
    });
    assert.deepEqual(await preparing.register(mintAddress, wallet, proof), {
      revenueWallet,
    });
    await assert.rejects(
      preparing.status(mintAddress, revenueWallet),
      /project_not_found/,
    );
    const saved = await save(0);
    assert.equal(saved.status, "saved");
    await assert.rejects(
      preparing.prepare(mintAddress, owner, 1, "lock", owner),
      /confirm_revenue_wallet/,
    );
    editable.accounts.set(
      revenueWallet,
      account(TOKEN_PROGRAM_ID, Buffer.alloc(0)),
    );
    await assert.rejects(
      preparing.prepare(mintAddress, owner, 1, "lock", revenueWallet),
      /invalid_revenue_wallet/,
    );
    editable.accounts.delete(revenueWallet);
    const strategy = createActivationService(
      projects,
      activations,
      locked.connection,
      mintAddress,
    );
    await assert.rejects(
      strategy.prepare(mintAddress, owner, 1, "lock", revenueWallet),
      /strategy_activation_unavailable/,
    );
    await assert.rejects(
      strategy.confirm(mintAddress, owner, 1),
      /strategy_activation_unavailable/,
    );
    const lock = await preparing.prepare(
      mintAddress,
      owner,
      1,
      "lock",
      revenueWallet,
    );
    assert.equal(lock.projectWallet, revenueWallet);
    assert.equal(lock.irreversible, true);
    await assert.rejects(
      preparing.confirm(mintAddress, owner, 1),
      /fee_route_unverified/,
    );
    const [first, retry] = await Promise.all([
      deployed.confirm(mintAddress, owner, 1),
      deployed.confirm(mintAddress, owner, 1),
    ]);
    assert.deepEqual(first, retry);
    assert.equal(first.revenueWallet, revenueWallet);
    assert.equal((await save(1)).status, "saved");
    await assert.rejects(
      deployed.confirm(mintAddress, owner, 2),
      /activation_conflict/,
    );
    assert.equal(
      (await deployed.status(mintAddress, owner)).activation?.draftVersion,
      1,
    );

    const ops = feeOperations(locked.connection, projects, activations, ledger);
    const data = getPumpProgram(locked.connection).coder.types.encode(
      "distributeCreatorFeesEvent",
      {
        timestamp: zero,
        mint,
        bondingCurve: bondingCurvePda(mint),
        sharingConfig: sharing,
        admin: creator,
        shareholders: [{ address: wallet, shareBps: 10_000 }],
        distributed: new BN(417),
        quoteMint: NATIVE_MINT,
      },
    );
    const signature = bs58.encode(randomBytes(64));
    const finalized = receipt(
      [],
      logs(PUMP_PROGRAM_ID, "DistributeCreatorFeesEvent", data),
    );
    finalized.transaction.signatures = [signature];
    locked.connection.getTransaction = (async (_signature, config) => {
      assert.equal(config?.commitment, "finalized");
      return finalized;
    }) as Connection["getTransaction"];
    await assert.rejects(
      ops.credit(mint, bs58.encode(randomBytes(64))),
      /finalized fee distribution/,
    );
    assert.equal((await ops.credit(mint, signature)).status, "recorded");
    assert.equal((await ops.credit(mint, signature)).status, "existing");
    const reservation = await ledger.reservePayout({
      mint: mintAddress,
      requestId: randomUUID(),
      minimumBaseUnits: "1",
      maximumBaseUnits: "500",
    });
    assert.equal(reservation.status, "reserved");
    if (reservation.status !== "reserved")
      throw new Error("Missing payout reservation");
    assert.equal(reservation.payout.amountBaseUnits, "417");
    assert.equal(reservation.payout.draftVersion, 1);
  },
);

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

test("$FEE buyback receipts must prove the exact capped buy and a matching burn", () => {
  const c = new Connection("http://127.0.0.1:8899");
  const coder = getPumpAmmProgram(c).coder;
  const projectMint = Keypair.generate().publicKey;
  const projectAccount = getAssociatedTokenAddressSync(
    projectMint,
    wallet,
    false,
    TOKEN_2022_PROGRAM_ID,
  );
  const buy = (fields: Record<string, unknown>) =>
    logs(
      PUMP_AMM_PROGRAM_ID,
      "BuyEvent",
      coder.types.encode("buyEvent", {
        ...coder.types.decode("buyEvent", Buffer.alloc(3000)),
        pool,
        user: wallet,
        userBaseTokenAccount: projectAccount,
        baseAmountOut: new BN(700),
        userQuoteAmountIn: new BN(990),
        ...fields,
      }),
    );
  const burn = (amount: bigint, decimals = 6) =>
    createBurnCheckedInstruction(
      projectAccount,
      projectMint,
      wallet,
      amount,
      decimals,
      [],
      TOKEN_2022_PROGRAM_ID,
    );
  const plan = {
    kind: "purchase-and-burn",
    pool: pool.toBase58(),
    owner: wallet.toBase58(),
    projectMint: projectMint.toBase58(),
    projectTokenProgram: TOKEN_2022_PROGRAM_ID.toBase58(),
    projectAccount: projectAccount.toBase58(),
    projectDecimals: 6,
    grossQuoteCapBaseUnits: "1000",
    netProjectBaseUnits: "700",
  } as const;
  assert.deepEqual(verifyPurchase(receipt([burn(700n)], buy({})), plan), {
    quote: 990n,
    base: 700n,
    burned: 700n,
  });
  assert.deepEqual(
    verifyPurchase(receipt([], buy({})), { ...plan, kind: "purchase" }),
    { quote: 990n, base: 700n, burned: 0n },
  );
  // no burn, a short burn, or a burn with the wrong decimals
  for (const ixs of [[], [burn(699n)], [burn(700n, 9)], [burn(350n), burn(350n)]])
    assert.throws(() => verifyPurchase(receipt(ixs, buy({})), plan), /Buyback burn/);
  // a buy over the cap, a different net amount, or into another account
  for (const fields of [
    { userQuoteAmountIn: new BN(1001) },
    { baseAmountOut: new BN(701) },
    { userBaseTokenAccount: Keypair.generate().publicKey },
  ])
    assert.throws(
      () => verifyPurchase(receipt([burn(700n)], buy(fields)), plan),
      /journaled amounts/,
    );
  // someone else's buy in the same pool is not this leg's receipt
  assert.throws(
    () =>
      verifyPurchase(
        receipt([burn(700n)], buy({ user: Keypair.generate().publicKey })),
        plan,
      ),
    /one matching PumpSwap buy/,
  );
  // a buy event logged by another program is ignored
  assert.throws(
    () =>
      verifyPurchase(
        receipt(
          [burn(700n)],
          logs(PUMP_AMM_PROGRAM_ID, "BuyEvent", Buffer.alloc(0), PUMP_PROGRAM_ID),
        ),
        plan,
      ),
    /one matching PumpSwap buy/,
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

test("preflight and setup planning agree on mint authority, migration and legacy sharing", async () => {
  const { describePumpProject } = await import("../src/pump/preflight.ts");
  const direct = await pumpFixture({
    quote: custom,
    quoteProgram: TOKEN_2022_PROGRAM_ID,
  });
  const directState = await inspectPumpProject(direct.connection, mint);
  assert.deepEqual(describePumpProject(directState, creator).setup, {
    status: "setup_available",
    authority: creator.toBase58(),
    nextStep: "create",
    irreversible: false,
  });
  assert.equal(
    describePumpProject(directState, wallet).setup.status,
    "creator_mismatch",
  );
  const editable = await pumpFixture({ configured: true });
  assert.deepEqual(
    describePumpProject(
      await inspectPumpProject(editable.connection, mint),
      creator,
    ).setup,
    {
      status: "setup_available",
      authority: creator.toBase58(),
      nextStep: "lock",
      irreversible: true,
    },
  );
  const migrating = await pumpFixture({ complete: true });
  assert.equal(
    describePumpProject(await inspectPumpProject(migrating.connection, mint))
      .setup.status,
    "canonical_pool_missing",
  );
  const legacy = await pumpFixture({ configured: true, configVersion: 1 });
  assert.equal(
    describePumpProject(await inspectPumpProject(legacy.connection, mint)).setup
      .status,
    "sharing_locked",
  );
  await assert.rejects(
    planPumpFeeSetup(legacy.connection, mint, creator, wallet, "lock"),
    /editable fee share/,
  );
});
