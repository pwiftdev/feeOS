import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ACCOUNT_SIZE,
  AccountLayout,
  AccountState,
  AccountType,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  decodeTransferCheckedInstruction,
  decodeTransferCheckedWithFeeInstruction,
  ExtensionType,
  getAccountLen,
  getAssociatedTokenAddressSync,
  getMintLen,
  getTypeLen,
  MintLayout,
  NATIVE_MINT,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  TransferFeeConfigLayout,
} from "@solana/spl-token";
import {
  type AccountInfo,
  type Connection,
  Keypair,
  PACKET_DATA_SIZE,
  PublicKey,
  SystemInstruction,
  SystemProgram,
  TransactionInstruction,
} from "@solana/web3.js";
import { planPayout } from "../src/payouts/index.ts";
import { validatePayoutPacket } from "../src/payouts/packet.ts";
import { checkedRecipients, makeCompiledPlan } from "../src/workflows/plan.ts";

function key(seed: number) {
  return Keypair.fromSeed(Buffer.alloc(32, seed)).publicKey;
}

const owner = key(20);
const payer = key(21);
const recipient = key(22);
const otherRecipient = key(23);
const quote = key(24);

function workflow(mint: PublicKey, program: PublicKey, count = 2) {
  const asset = {
    projectMint: key(25).toBase58(),
    quoteMint: mint.toBase58(),
    quoteTokenProgram: program.toBase58(),
    quoteDecimals: mint.equals(NATIVE_MINT) ? 9 : 6,
  };
  const wallets = [recipient, otherRecipient, key(26), key(27), key(28)];
  return makeCompiledPlan(
    asset,
    checkedRecipients(
      wallets.slice(0, count).map((wallet) => ({
        address: wallet.toBase58(),
        basisPoints: 10_000 / count,
      })),
      asset,
    ),
  );
}

function account(owner: PublicKey, data = Buffer.alloc(0), lamports = 1_000) {
  return {
    owner,
    data,
    lamports,
    executable: false,
  } satisfies AccountInfo<Buffer>;
}

function rpcFixture() {
  const accounts = new Map<string, AccountInfo<Buffer>>();
  const state = {
    slot: 120,
    epoch: { epoch: 5, absoluteSlot: 130, slotIndex: 30, slotsInEpoch: 100 },
  };
  const requests: {
    type: "accounts" | "epoch";
    commitment?: string;
    minContextSlot?: number;
  }[] = [];
  const connection = {
    async getMultipleAccountsInfoAndContext(keys, options) {
      assert(typeof options === "object" && options !== null);
      assert.equal(
        new Set(keys.map((address) => address.toBase58())).size,
        keys.length,
      );
      requests.push({ type: "accounts", ...options });
      return {
        context: { slot: state.slot },
        value: keys.map((address) => accounts.get(address.toBase58()) ?? null),
      };
    },
    async getEpochInfo(options) {
      assert(typeof options === "object" && options !== null);
      requests.push({ type: "epoch", ...options });
      return state.epoch;
    },
  } satisfies Pick<
    Connection,
    "getMultipleAccountsInfoAndContext" | "getEpochInfo"
  >;
  const set = (key: PublicKey, info: AccountInfo<Buffer>) =>
    accounts.set(key.toBase58(), info);
  set(owner, account(SystemProgram.programId));
  set(payer, account(SystemProgram.programId));
  return { connection: connection as Connection, requests, set, state };
}

function extensionBody(
  data: Buffer,
  accountType: AccountType,
  extension: ExtensionType,
) {
  data[ACCOUNT_SIZE] = accountType;
  const start = ACCOUNT_SIZE + 1;
  data.writeUInt16LE(extension, start);
  data.writeUInt16LE(getTypeLen(extension), start + 2);
  return data.subarray(start + 4);
}

function mintData(extension?: ExtensionType, decimals = 6) {
  const data = Buffer.alloc(
    getMintLen(extension === undefined ? [] : [extension]),
  );
  MintLayout.encode(
    {
      mintAuthorityOption: 0,
      mintAuthority: PublicKey.default,
      supply: 10_000n,
      decimals,
      isInitialized: true,
      freezeAuthorityOption: 0,
      freezeAuthority: PublicKey.default,
    },
    data,
  );
  if (extension !== undefined) {
    const body = extensionBody(data, AccountType.Mint, extension);
    if (extension === ExtensionType.TransferFeeConfig)
      TransferFeeConfigLayout.encode(
        {
          transferFeeConfigAuthority: owner,
          withdrawWithheldAuthority: owner,
          withheldAmount: 0n,
          olderTransferFee: {
            epoch: 0n,
            maximumFee: 3n,
            transferFeeBasisPoints: 250,
          },
          newerTransferFee: {
            epoch: 6n,
            maximumFee: 7n,
            transferFeeBasisPoints: 500,
          },
        },
        body,
      );
  }
  return data;
}

function tokenData(
  wallet: PublicKey,
  amount: bigint,
  extension?: ExtensionType,
) {
  const data = Buffer.alloc(
    getAccountLen(extension === undefined ? [] : [extension]),
  );
  AccountLayout.encode(
    {
      mint: quote,
      owner: wallet,
      amount,
      delegateOption: 0,
      delegate: PublicKey.default,
      state: AccountState.Initialized,
      isNativeOption: 0,
      isNative: 0n,
      delegatedAmount: 0n,
      closeAuthorityOption: 0,
      closeAuthority: PublicKey.default,
    },
    data,
  );
  if (extension !== undefined)
    extensionBody(data, AccountType.Account, extension);
  return data;
}

function tokenFixture(program: PublicKey, withFee = false, recipientCount = 2) {
  const rpc = rpcFixture();
  const ata = (wallet: PublicKey) =>
    getAssociatedTokenAddressSync(quote, wallet, false, program);
  const source = ata(owner);
  rpc.set(
    quote,
    account(
      program,
      mintData(withFee ? ExtensionType.TransferFeeConfig : undefined),
    ),
  );
  rpc.set(
    source,
    account(
      program,
      tokenData(
        owner,
        1_000n,
        withFee ? ExtensionType.TransferFeeAmount : undefined,
      ),
    ),
  );
  const input = {
    plan: workflow(quote, program, recipientCount),
    feePayer: payer,
    revenueWallet: owner,
    totalBaseUnits: 200n,
  };
  return { ...rpc, ata, source, input };
}

test("plans native SOL from a finalized snapshot without zero-amount transfers", async () => {
  const { connection, requests } = rpcFixture();
  const input = {
    plan: workflow(NATIVE_MINT, TOKEN_PROGRAM_ID),
    revenueWallet: owner,
    feePayer: payer,
    totalBaseUnits: "1",
    minContextSlot: 119,
  };
  const result = await planPayout(connection, input);
  assert.deepEqual(requests, [
    { type: "accounts", commitment: "finalized", minContextSlot: 119 },
  ]);
  assert.deepEqual(result.requiredSigners, [payer, owner]);
  assert.equal(result.minContextSlot, 120);
  assert.equal(result.sourceAccount, owner.toBase58());
  assert.equal(result.netBaseUnits, "1");
  assert.equal(result.feeBaseUnits, "0");
  assert.equal(
    result.payouts.filter((entry) => entry.amountBaseUnits === "0").length,
    1,
  );
  assert.equal(result.instructions.length, 1);
  const transfer = SystemInstruction.decodeTransfer(result.instructions[0]);
  assert(transfer.fromPubkey.equals(owner));
  assert.equal(transfer.lamports, 1n);
  assert.equal(
    transfer.toPubkey.toBase58(),
    result.payouts.find((entry) => entry.amountBaseUnits === "1")?.address,
  );
  assert(result.packetBytes <= PACKET_DATA_SIZE);

  const selfPaid = await planPayout(connection, { ...input, feePayer: owner });
  assert.deepEqual(selfPaid.requiredSigners, [owner]);
  assert(selfPaid.packetBytes < result.packetBytes);
  await assert.rejects(
    planPayout(connection, {
      ...input,
      feePayer: owner,
      totalBaseUnits: 1_000n,
    }),
    /insufficient SOL/,
  );
  assert.equal(
    (await planPayout(connection, { ...input, totalBaseUnits: 1_000n }))
      .netBaseUnits,
    "1000",
  );
});

test("rejects stale or unsafe SOL accounts before building instructions", async () => {
  const { connection, set } = rpcFixture();
  const input = {
    plan: workflow(NATIVE_MINT, TOKEN_PROGRAM_ID),
    revenueWallet: owner,
    feePayer: payer,
    totalBaseUnits: 5n,
  };
  await assert.rejects(
    planPayout(connection, { ...input, minContextSlot: 121 }),
    /snapshot is stale/,
  );
  await assert.rejects(
    planPayout(connection, { ...input, minContextSlot: -1 }),
    /context slot is invalid/,
  );
  await assert.rejects(
    planPayout(connection, { ...input, totalBaseUnits: 0n }),
    /positive amount/,
  );
  await assert.rejects(
    planPayout(connection, { ...input, revenueWallet: recipient }),
    /back into the revenue wallet/,
  );
  set(payer, account(SystemProgram.programId, undefined, 0));
  await assert.rejects(planPayout(connection, input), /no SOL/);
  set(payer, account(SystemProgram.programId));
  set(recipient, account(TOKEN_PROGRAM_ID));
  await assert.rejects(
    planPayout(connection, input),
    /Recipient must be a system wallet/,
  );
});

test("builds checked SPL transfers, creating only absent recipient accounts", async () => {
  const program = TOKEN_PROGRAM_ID;
  const { ata, connection, input, set, source } = tokenFixture(program);
  set(ata(recipient), account(program, tokenData(recipient, 10n)));
  const result = await planPayout(connection, input);
  assert.equal(result.sourceAccount, source.toBase58());
  assert.equal(result.transferFee, null);
  assert.equal(result.instructions.length, 3);

  const transfers = result.instructions
    .filter((instruction) => instruction.programId.equals(program))
    .map((instruction) =>
      decodeTransferCheckedInstruction(instruction, program),
    );
  assert.equal(transfers.length, 2);
  for (const { data, keys } of transfers) {
    assert.equal(data.amount, 100n);
    assert.equal(data.decimals, 6);
    assert(keys.source.pubkey.equals(source));
    assert(keys.owner.pubkey.equals(owner));
    assert(keys.mint.pubkey.equals(quote));
  }
  const create = result.instructions.find((instruction) =>
    instruction.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID),
  );
  assert(create);
  assert.deepEqual(create.data, Buffer.from([1]));
  assert(create.keys[1].pubkey.equals(ata(otherRecipient)));
});

test("rejects SPL token owner, program, decimal and balance mismatches", async () => {
  const program = TOKEN_PROGRAM_ID;
  const { ata, connection, input, set, source } = tokenFixture(program);
  await assert.rejects(
    planPayout(connection, { ...input, totalBaseUnits: 1_001n }),
    /insufficient funds/,
  );
  set(source, account(program, tokenData(recipient, 1_000n)));
  await assert.rejects(
    planPayout(connection, input),
    /wrong mint, owner or state/,
  );
  set(source, account(TOKEN_2022_PROGRAM_ID, tokenData(owner, 1_000n)));
  await assert.rejects(planPayout(connection, input), /wrong token program/);
  set(source, account(program, tokenData(owner, 1_000n)));
  set(quote, account(program, mintData(undefined, 9)));
  await assert.rejects(planPayout(connection, input), /decimals or state/);
  set(quote, account(program, mintData()));
  set(ata(recipient), account(program, tokenData(otherRecipient, 10n)));
  await assert.rejects(
    planPayout(connection, input),
    /wrong mint, owner or state/,
  );
});

test("uses Token-2022 fee epoch, ceiling and cap in each checked instruction", async () => {
  const program = TOKEN_2022_PROGRAM_ID;
  const { connection, input, requests, state } = tokenFixture(program, true);
  const expectedTransferFee = {
    epoch: 5,
    basisPoints: 250,
    maximumFeeBaseUnits: "3",
  };
  const result = await planPayout(connection, {
    ...input,
    totalBaseUnits: 150n,
    expectedTransferFee,
  });
  assert.deepEqual(result.transferFee, expectedTransferFee);
  assert.deepEqual(requests[1], {
    type: "epoch",
    commitment: "finalized",
    minContextSlot: 120,
  });
  assert.deepEqual(
    result.payouts.map(({ amountBaseUnits, feeBaseUnits, netBaseUnits }) => [
      amountBaseUnits,
      feeBaseUnits,
      netBaseUnits,
    ]),
    [
      ["75", "2", "73"],
      ["75", "2", "73"],
    ],
  );
  assert.equal(result.netBaseUnits, "146");
  assert.equal(result.feeBaseUnits, "4");
  const transfers = result.instructions.filter((instruction) =>
    instruction.programId.equals(program),
  );
  assert.equal(transfers.length, 2);
  for (const instruction of transfers) {
    const { data } = decodeTransferCheckedWithFeeInstruction(
      instruction,
      program,
    );
    assert.equal(data.amount, 75n);
    assert.equal(data.decimals, 6);
    assert.equal(data.fee, 2n);
  }
  const capped = await planPayout(connection, {
    ...input,
    totalBaseUnits: 800n,
    expectedTransferFee,
  });
  assert.equal(capped.feeBaseUnits, "6");
  assert.equal(capped.netBaseUnits, "794");
  await assert.rejects(
    planPayout(connection, { ...input, totalBaseUnits: 2n }),
    /zero tokens/,
  );

  state.epoch = {
    epoch: 6,
    absoluteSlot: 200,
    slotIndex: 10,
    slotsInEpoch: 100,
  };
  await assert.rejects(planPayout(connection, input), /fee context is stale/);
  state.slot = 199;
  await assert.rejects(
    planPayout(connection, { ...input, expectedTransferFee }),
    /fee context is stale/,
  );
  assert.deepEqual((await planPayout(connection, input)).transferFee, {
    epoch: 6,
    basisPoints: 500,
    maximumFeeBaseUnits: "7",
  });
});

test("rejects unsupported, absent and malformed Token-2022 extensions", async () => {
  const program = TOKEN_2022_PROGRAM_ID;
  const { ata, connection, input, set, source } = tokenFixture(program, true);
  set(source, account(program, tokenData(owner, 1_000n)));
  await assert.rejects(
    planPayout(connection, input),
    /lacks its transfer fee extension/,
  );
  set(
    source,
    account(program, tokenData(owner, 1_000n, ExtensionType.TransferFeeAmount)),
  );
  set(ata(recipient), account(program, tokenData(recipient, 0n)));
  await assert.rejects(
    planPayout(connection, input),
    /lacks its transfer fee extension/,
  );
  set(
    ata(recipient),
    account(program, tokenData(recipient, 0n, ExtensionType.TransferFeeAmount)),
  );
  assert.equal((await planPayout(connection, input)).feeBaseUnits, "6");

  set(quote, account(program, mintData(ExtensionType.TransferHook)));
  await assert.rejects(
    planPayout(connection, input),
    /unsupported or malformed extensions/,
  );
  const malformed = mintData(ExtensionType.MetadataPointer);
  malformed.writeUInt16LE(65, ACCOUNT_SIZE + 3);
  set(quote, account(program, malformed));
  await assert.rejects(
    planPayout(connection, input),
    /unsupported or malformed extensions/,
  );
  set(quote, account(program, mintData(ExtensionType.MetadataPointer)));
  assert.equal(
    (await planPayout(connection, { ...input, expectedTransferFee: null }))
      .feeBaseUnits,
    "0",
  );
});

test("fits five new Token-2022 recipients and rejects arbitrary signer or packet growth", async () => {
  const { connection, input } = tokenFixture(TOKEN_2022_PROGRAM_ID, true, 5);
  const result = await planPayout(connection, input);
  assert.equal(result.instructions.length, 10);
  assert(result.packetBytes <= PACKET_DATA_SIZE);

  const instruction = (dataSize: number, extraSigner = false) =>
    new TransactionInstruction({
      programId: SystemProgram.programId,
      keys: [
        { pubkey: owner, isSigner: true, isWritable: true },
        ...(extraSigner
          ? [{ pubkey: recipient, isSigner: true, isWritable: false }]
          : []),
      ],
      data: Buffer.alloc(dataSize),
    });
  assert.throws(
    () => validatePayoutPacket(payer, owner, [instruction(1, true)]),
    /unexpected signer/,
  );
  for (const size of [1_100, 1_500])
    assert.throws(
      () => validatePayoutPacket(payer, owner, [instruction(size)]),
      /does not fit/,
    );
});
