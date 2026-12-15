import assert from "node:assert/strict";
import { test } from "node:test";
import bs58 from "bs58";
import {
  PilotWalletError,
  readUnsignedPilotTransaction,
  sendPilotTransaction,
  supportsPilotSending,
  type PilotAccount,
  type PilotWallet,
} from "../src/lib/pilot/wallet.ts";

const publicKey = new Uint8Array(32).fill(17);
const ownerWallet = bs58.encode(publicKey);
const sendFeature = "solana:signAndSendTransaction";
const chain = "solana:mainnet";
const account: PilotAccount = {
  address: ownerWallet,
  publicKey,
  chains: [chain],
  features: ["solana:signMessage", sendFeature],
};

function unsignedSetup(key = publicKey) {
  return Buffer.concat([
    Buffer.from([1]),
    Buffer.alloc(64),
    Buffer.from([0x80, 1, 0, 1, 2]),
    key,
    Buffer.alloc(32, 18),
    Buffer.alloc(32, 19),
    Buffer.from([1, 1, 0, 1, 4, 0]),
  ]);
}

function fixtureWallet(send: (...params: unknown[]) => unknown) {
  return {
    name: "Fixture wallet",
    version: "1.0.0",
    icon: "data:image/svg+xml;base64,",
    accounts: [account],
    chains: [chain],
    features: {
      "standard:connect": { connect: async () => ({ accounts: [account] }) },
      "solana:signMessage": { signMessage: () => [] },
      [sendFeature]: {
        supportedTransactionVersions: [0],
        signAndSendTransaction: send,
      },
    },
  } satisfies PilotWallet;
}

test("the wallet review accepts only an unsigned v0 packet from the project creator", () => {
  const transaction = unsignedSetup();
  const base64 = transaction.toString("base64");
  assert.deepEqual(
    readUnsignedPilotTransaction(base64, ownerWallet),
    Uint8Array.from(transaction),
  );
  assert.throws(
    () => readUnsignedPilotTransaction(base64, "incorrect payer"),
    PilotWalletError,
  );
  assert.throws(
    () => readUnsignedPilotTransaction(` ${base64}`, ownerWallet),
    PilotWalletError,
  );
  assert.throws(
    () =>
      readUnsignedPilotTransaction(
        unsignedSetup(Buffer.alloc(32, 20)).toString("base64"),
        ownerWallet,
      ),
    PilotWalletError,
  );
  for (const [offset, value] of [
    [0, 2],
    [1, 5],
    [65, 1],
    [66, 2],
    [67, 1],
  ]) {
    const altered = Buffer.from(transaction);
    altered[offset] = value;
    assert.throws(
      () =>
        readUnsignedPilotTransaction(altered.toString("base64"), ownerWallet),
      PilotWalletError,
    );
  }
});

test("wallet request pins chain, payer, original bytes and signature output", async () => {
  const supplied = unsignedSetup();
  const result = new Uint8Array(64).fill(50);
  let requests = 0;
  const wallet = fixtureWallet(async (input) => {
    requests++;
    assert.deepEqual(input, {
      account,
      chain,
      transaction: Uint8Array.from(supplied),
      options: {
        commitment: "confirmed",
        preflightCommitment: "confirmed",
        skipPreflight: false,
      },
    });
    return [{ signature: result }];
  });
  assert.equal(supportsPilotSending(wallet), true);
  const base64 = supplied.toString("base64");
  await assert.rejects(
    sendPilotTransaction(
      wallet,
      { ...account, address: "another" },
      ownerWallet,
      base64,
    ),
    PilotWalletError,
  );
  await assert.rejects(
    sendPilotTransaction(
      wallet,
      { ...account, features: ["solana:signMessage"] },
      ownerWallet,
      base64,
    ),
    PilotWalletError,
  );
  await assert.rejects(
    sendPilotTransaction(wallet, account, ownerWallet, "bad value"),
    PilotWalletError,
  );
  assert.equal(requests, 0);
  assert.equal(
    await sendPilotTransaction(wallet, account, ownerWallet, base64),
    bs58.encode(result),
  );
  assert.equal(requests, 1);
  const invalidWallet = fixtureWallet(async () => [
    { signature: new Uint8Array(63) },
  ]);
  await assert.rejects(
    sendPilotTransaction(invalidWallet, account, ownerWallet, base64),
    /valid transaction signature/,
  );
});
