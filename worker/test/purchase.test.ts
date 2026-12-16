import assert from "node:assert/strict";
import { test } from "node:test";
import BN from "bn.js";
import {
  FEE_CONFIG_SIZE_POST_EXOTIC,
  GLOBAL_CONFIG_PDA,
  lpMintPda,
  OFFLINE_PUMP_AMM_PROGRAM,
  POOL_ACCOUNT_NEW_SIZE,
  poolPda,
  PUMP_AMM_FEE_CONFIG_PDA,
  PUMP_AMM_PROGRAM_ID,
  PUMP_FEE_PROGRAM_ID,
  userVolumeAccumulatorPda,
} from "@pump-fun/pump-swap-sdk";
import {
  ACCOUNT_SIZE,
  AccountLayout,
  AccountState,
  AccountType,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  ExtensionType,
  getAssociatedTokenAddressSync,
  getMintLen,
  MintLayout,
  NATIVE_MINT,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  TransferFeeConfigLayout,
} from "@solana/spl-token";
import {
  Keypair,
  PublicKey,
  SystemProgram,
  TransactionMessage,
  VersionedTransaction,
  type AccountInfo,
  type Connection,
} from "@solana/web3.js";
import { planPumpSwapPurchase } from "../src/pump/purchase.ts";

const key = () => Keypair.generate().publicKey;
const zero = new BN(0);
const owner = key();
const feePayer = key();
const creator = key();
const project = {
  mint: key(),
  tokenProgram: TOKEN_2022_PROGRAM_ID,
  decimals: 6,
};
const customQuote = {
  mint: key(),
  tokenProgram: TOKEN_PROGRAM_ID,
  decimals: 6,
};
const solQuote = {
  mint: NATIVE_MINT,
  tokenProgram: TOKEN_PROGRAM_ID,
  decimals: 9,
};
type Asset = typeof project;

const info = (
  owner: PublicKey,
  data: Buffer,
  lamports = 1,
): AccountInfo<Buffer> => ({
  owner,
  data,
  lamports,
  executable: false,
});

function mintAccount(asset: Asset, fee = false) {
  const data = Buffer.alloc(
    fee ? getMintLen([ExtensionType.TransferFeeConfig]) : MintLayout.span,
  );
  MintLayout.encode(
    {
      mintAuthorityOption: 0,
      mintAuthority: PublicKey.default,
      supply: 10_000_000_000n,
      decimals: asset.decimals,
      isInitialized: true,
      freezeAuthorityOption: 0,
      freezeAuthority: PublicKey.default,
    },
    data,
  );
  if (fee) {
    const config = { epoch: 0n, maximumFee: 100n, transferFeeBasisPoints: 150 };
    data[ACCOUNT_SIZE] = AccountType.Mint;
    data.writeUInt16LE(ExtensionType.TransferFeeConfig, ACCOUNT_SIZE + 1);
    data.writeUInt16LE(TransferFeeConfigLayout.span, ACCOUNT_SIZE + 3);
    TransferFeeConfigLayout.encode(
      {
        transferFeeConfigAuthority: PublicKey.default,
        withdrawWithheldAuthority: PublicKey.default,
        withheldAmount: 0n,
        olderTransferFee: config,
        newerTransferFee: config,
      },
      data.subarray(ACCOUNT_SIZE + 5),
    );
  }
  return info(asset.tokenProgram, data);
}

function tokenAccount(asset: Asset, wallet: PublicKey, amount: bigint) {
  const data = Buffer.alloc(AccountLayout.span);
  AccountLayout.encode(
    {
      mint: asset.mint,
      owner: wallet,
      amount,
      delegateOption: 0,
      delegate: PublicKey.default,
      state: AccountState.Initialized,
      isNativeOption: asset.mint.equals(NATIVE_MINT) ? 1 : 0,
      isNative: 0n,
      delegatedAmount: 0n,
      closeAuthorityOption: 0,
      closeAuthority: PublicKey.default,
    },
    data,
  );
  return info(asset.tokenProgram, data);
}

async function fixture(quote = customQuote, reverse = false) {
  const baseMint = reverse ? quote.mint : project.mint;
  const quoteMint = reverse ? project.mint : quote.mint;
  const pool = poolPda(1, creator, baseMint, quoteMint);
  const poolBaseTokenAccount = key();
  const poolQuoteTokenAccount = key();
  const volume = userVolumeAccumulatorPda(owner);
  const protocolRecipient = key();
  const baseAccount = getAssociatedTokenAddressSync(
    project.mint,
    owner,
    false,
    project.tokenProgram,
  );
  const quoteAccount = getAssociatedTokenAddressSync(
    quote.mint,
    owner,
    false,
    quote.tokenProgram,
  );
  const accounts = new Map<string, AccountInfo<Buffer>>();
  const set = (key: PublicKey, account: AccountInfo<Buffer>) =>
    accounts.set(key.toBase58(), account);
  const poolInfo = async (changed: Record<string, unknown> = {}) => {
    const encoded = await OFFLINE_PUMP_AMM_PROGRAM.coder.accounts.encode(
      "pool",
      {
        poolBump: 0,
        index: 1,
        creator,
        baseMint,
        quoteMint,
        lpMint: lpMintPda(pool),
        poolBaseTokenAccount,
        poolQuoteTokenAccount,
        lpSupply: new BN(100_000_000),
        coinCreator: key(),
        isMayhemMode: false,
        isCashbackCoin: false,
        isHolderReward: false,
        virtualQuoteReserves: new BN(-50_000),
        creatorFeeBps: zero,
        canEditCreatorFee: false,
        protocolFees: new BN(50_000),
        creatorFees: zero,
        ...changed,
      },
    );
    const data = Buffer.alloc(POOL_ACCOUNT_NEW_SIZE);
    encoded.copy(data);
    return info(PUMP_AMM_PROGRAM_ID, data);
  };
  const initialPool = await poolInfo();
  set(pool, initialPool);
  set(
    GLOBAL_CONFIG_PDA,
    info(
      PUMP_AMM_PROGRAM_ID,
      await OFFLINE_PUMP_AMM_PROGRAM.coder.accounts.encode("globalConfig", {
        admin: key(),
        lpFeeBasisPoints: new BN(20),
        protocolFeeBasisPoints: new BN(5),
        disableFlags: 0,
        protocolFeeRecipients: Array(8).fill(protocolRecipient),
        coinCreatorFeeBasisPoints: new BN(5),
        adminSetCoinCreatorAuthority: key(),
        whitelistPda: key(),
        reservedFeeRecipient: key(),
        mayhemModeEnabled: false,
        reservedFeeRecipients: Array(7).fill(protocolRecipient),
        isCashbackEnabled: false,
        buybackFeeRecipients: Array(8).fill(protocolRecipient),
        buybackBasisPoints: zero,
        boostAuthority: key(),
        boostEnabled: false,
        creatorFeeConfigurable: false,
        maxConfigurableCreatorFeeBps: zero,
      }),
    ),
  );
  const fees = {
    lpFeeBps: new BN(20),
    protocolFeeBps: new BN(5),
    creatorFeeBps: new BN(5),
  };
  // the live account is allocated at full size; the encoded fields sit at the front
  const feeConfig = Buffer.alloc(FEE_CONFIG_SIZE_POST_EXOTIC);
  (
    await OFFLINE_PUMP_AMM_PROGRAM.coder.accounts.encode("feeConfig", {
      admin: key(),
      flatFees: fees,
      feeTiers: [],
      stableFeeTiers: [],
      exoticFlatFees: fees,
    })
  ).copy(feeConfig);
  set(PUMP_AMM_FEE_CONFIG_PDA, info(PUMP_FEE_PROGRAM_ID, feeConfig));
  set(
    volume,
    info(
      PUMP_AMM_PROGRAM_ID,
      await OFFLINE_PUMP_AMM_PROGRAM.coder.accounts.encode(
        "userVolumeAccumulator",
        {
          user: owner,
          needsClaim: false,
          totalUnclaimedTokens: zero,
          totalClaimedTokens: zero,
          currentSolVolume: zero,
          lastUpdateTimestamp: zero,
        },
      ),
    ),
  );
  set(project.mint, mintAccount(project));
  set(quote.mint, mintAccount(quote));
  set(poolBaseTokenAccount, tokenAccount(project, pool, 500_000_000n));
  set(poolQuoteTokenAccount, tokenAccount(quote, pool, 200_000_000n));
  if (!quote.mint.equals(NATIVE_MINT))
    set(quoteAccount, tokenAccount(quote, owner, 5_000_000n));
  set(owner, info(SystemProgram.programId, Buffer.alloc(0), 50_000_000));
  set(feePayer, info(SystemProgram.programId, Buffer.alloc(0), 50_000_000));
  const controls = { slot: 101, failSimulation: false, simulated: 0 };
  const connection = {
    async getAccountInfoAndContext(
      key: PublicKey,
      options: { commitment: string; minContextSlot: number },
    ) {
      assert(key.equals(pool));
      assert.deepEqual(options, {
        commitment: "finalized",
        minContextSlot: 99,
      });
      return { context: { slot: 100 }, value: initialPool };
    },
    async getMultipleAccountsInfoAndContext(
      keys: PublicKey[],
      options: { commitment: string; minContextSlot: number },
    ) {
      assert.deepEqual(options, {
        commitment: "finalized",
        minContextSlot: 100,
      });
      return {
        context: { slot: controls.slot },
        value: keys.map((key) => accounts.get(key.toBase58()) ?? null),
      };
    },
    async getLatestBlockhash(options: {
      commitment: string;
      minContextSlot: number;
    }) {
      assert.deepEqual(options, {
        commitment: "confirmed",
        minContextSlot: 101,
      });
      return { blockhash: key().toBase58(), lastValidBlockHeight: 500 };
    },
    async simulateTransaction(
      tx: VersionedTransaction,
      options: {
        commitment: string;
        minContextSlot: number;
        sigVerify: boolean;
      },
    ) {
      assert.deepEqual(options, {
        commitment: "confirmed",
        minContextSlot: 101,
        sigVerify: false,
        replaceRecentBlockhash: true,
      });
      assert(tx.signatures.every((value) => value.every((byte) => byte === 0)));
      controls.simulated++;
      return {
        value: {
          err: controls.failSimulation
            ? { InstructionError: [0, "InvalidArgument"] }
            : null,
        },
      };
    },
  } as unknown as Connection;
  const input = {
    pool,
    project,
    quote,
    owner,
    feePayer,
    maxQuoteBaseUnits: 1_000_000n,
    minProjectBaseUnits: 1_000_000n,
    slippageBps: 100,
    minContextSlot: 99,
    burn: false,
  };
  return {
    connection,
    input,
    controls,
    set,
    accounts,
    poolInfo,
    baseAccount,
    quoteAccount,
    volume,
  };
}

function inspectTransaction(value: string) {
  const tx = VersionedTransaction.deserialize(Buffer.from(value, "base64"));
  const { instructions, payerKey } = TransactionMessage.decompile(tx.message);
  assert(payerKey.equals(feePayer));
  assert.deepEqual(tx.message.staticAccountKeys.slice(0, 2), [feePayer, owner]);
  return instructions;
}

test("pins an exact net buy and caps the quote, with a matching atomic burn", async () => {
  const { connection, input, controls, baseAccount, quoteAccount } =
    await fixture();
  const proposed = await planPumpSwapPurchase(connection, {
    ...input,
    burn: true,
  });
  assert.equal(controls.simulated, 1);
  assert.equal(proposed.lastValidBlockHeight, 500);
  const { operation } = proposed;
  assert.equal(operation.kind, "purchase-and-burn");
  assert.equal(operation.minContextSlot, 101);
  assert(BigInt(operation.grossQuoteCapBaseUnits) <= input.maxQuoteBaseUnits);
  assert(BigInt(operation.netProjectBaseUnits) >= input.minProjectBaseUnits);
  assert(
    BigInt(operation.expectedGrossQuoteBaseUnits) <
      BigInt(operation.grossQuoteCapBaseUnits),
  );
  const instructions = inspectTransaction(proposed.unsignedTransactionBase64);
  assert.equal(instructions.length, 4);
  for (const create of instructions.slice(0, 2)) {
    assert(create.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID));
    assert(create.keys[0].pubkey.equals(feePayer));
  }
  const [, , trade, burn] = instructions;
  assert(trade.programId.equals(PUMP_AMM_PROGRAM_ID));
  assert(trade.keys[5].pubkey.equals(baseAccount));
  assert(trade.keys[6].pubkey.equals(quoteAccount));
  assert.equal(
    trade.data.readBigUInt64LE(8).toString(),
    operation.netProjectBaseUnits,
  );
  assert.equal(
    trade.data.readBigUInt64LE(16).toString(),
    operation.grossQuoteCapBaseUnits,
  );
  assert(burn.programId.equals(project.tokenProgram));
  assert(burn.keys[0].pubkey.equals(baseAccount));
  assert(burn.keys[1].pubkey.equals(project.mint));
  assert.equal(burn.data[0], 15);
  assert.equal(
    burn.data.readBigUInt64LE(1).toString(),
    operation.netProjectBaseUnits,
  );
  assert.equal(burn.data[9], project.decimals);
});

test("wraps only the SOL shortfall, funds ATAs separately and keeps inventory for LP", async () => {
  const { connection, input, set, quoteAccount } = await fixture(solQuote);
  set(quoteAccount, tokenAccount(solQuote, owner, 500_000n));
  const proposed = await planPumpSwapPurchase(connection, input);
  const { operation } = proposed;
  assert.equal(operation.kind, "purchase");
  assert.equal(
    BigInt(operation.nativeLamportsWrapped),
    BigInt(operation.grossQuoteCapBaseUnits) - 500_000n,
  );
  const instructions = inspectTransaction(proposed.unsignedTransactionBase64);
  const wrap = instructions.find((ix) =>
    ix.programId.equals(SystemProgram.programId),
  );
  assert(wrap);
  assert(wrap.keys[0].pubkey.equals(owner));
  assert(wrap.keys[1].pubkey.equals(quoteAccount));
  assert.equal(
    wrap.data.readBigUInt64LE(4).toString(),
    operation.nativeLamportsWrapped,
  );
  assert.equal(
    instructions.filter((ix) => ix.programId.equals(TOKEN_PROGRAM_ID)).length,
    1,
  );
  assert(instructions.at(-1)?.programId.equals(PUMP_AMM_PROGRAM_ID));
});

test("rejects mismatched pool accounts, stale data and unusable funding before simulation", async () => {
  const reverse = await fixture(customQuote, true);
  await assert.rejects(
    planPumpSwapPurchase(reverse.connection, reverse.input),
    /pinned project as pool base/,
  );
  const stale = await fixture();
  stale.controls.slot = 99;
  await assert.rejects(
    planPumpSwapPurchase(stale.connection, stale.input),
    /snapshot is stale/,
  );
  const changed = await fixture();
  changed.set(
    changed.input.pool,
    await changed.poolInfo({ poolQuoteTokenAccount: key() }),
  );
  await assert.rejects(
    planPumpSwapPurchase(changed.connection, changed.input),
    /accounts changed/,
  );
  const missingVolume = await fixture();
  missingVolume.accounts.delete(missingVolume.volume.toBase58());
  await assert.rejects(
    planPumpSwapPurchase(missingVolume.connection, missingVolume.input),
    /trader volume/,
  );
  const insufficient = await fixture();
  insufficient.set(
    insufficient.quoteAccount,
    tokenAccount(customQuote, owner, 3n),
  );
  await assert.rejects(
    planPumpSwapPurchase(insufficient.connection, insufficient.input),
    /insufficient quote funds/,
  );
  const baseline = await fixture();
  await assert.rejects(
    planPumpSwapPurchase(baseline.connection, {
      ...baseline.input,
      minProjectBaseUnits: 100_000_000n,
    }),
    /minimum net project output/,
  );
  await assert.rejects(
    planPumpSwapPurchase(baseline.connection, {
      ...baseline.input,
      feePayer: owner,
    }),
    /separate SOL fee payer/,
  );
  assert.equal(baseline.controls.simulated, 0);
});

test("rejects unsafe output token semantics and returns no artifact when simulation fails", async () => {
  const taxed = await fixture();
  taxed.set(project.mint, mintAccount(project, true));
  await assert.rejects(
    planPumpSwapPurchase(taxed.connection, { ...taxed.input, burn: true }),
    /transfer fees on the project mint/,
  );
  assert.equal(taxed.controls.simulated, 0);
  const wrongProgram = await fixture();
  wrongProgram.set(
    customQuote.mint,
    mintAccount({ ...customQuote, tokenProgram: TOKEN_2022_PROGRAM_ID }),
  );
  await assert.rejects(
    planPumpSwapPurchase(wrongProgram.connection, wrongProgram.input),
    /wrong token program/,
  );
  const race = await fixture();
  race.controls.failSimulation = true;
  await assert.rejects(
    planPumpSwapPurchase(race.connection, race.input),
    /simulation failed/,
  );
  assert.equal(race.controls.simulated, 1);
});
