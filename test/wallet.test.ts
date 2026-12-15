import assert from "node:assert/strict";
import { test } from "node:test";
import bs58 from "bs58";
import {
  WalletError,
  readUnsignedTransaction,
  signTransactions,
  supportsWallet,
  type SolanaAccount,
  type SolanaWallet,
} from "../src/lib/wallet.ts";

const publicKey = new Uint8Array(32).fill(17);
const owner = bs58.encode(publicKey);
const chain = "solana:mainnet";
const signFeature = "solana:signTransaction";
const account: SolanaAccount = {
  address: owner,
  publicKey,
  chains: [chain],
  features: ["solana:signMessage", signFeature],
};

function unsigned(key = publicKey, fill = 18) {
  return Buffer.concat([
    Buffer.from([1]),
    Buffer.alloc(64),
    Buffer.from([0x80, 1, 0, 1, 2]),
    key,
    Buffer.alloc(32, fill),
    Buffer.alloc(32, 19),
    Buffer.from([1, 1, 0, 1, 4, 0]),
  ]);
}

function fixture(sign: (...inputs: { transaction: Uint8Array }[]) => unknown) {
  return {
    name: "Fixture wallet",
    version: "1.0.0",
    icon: "data:image/svg+xml;base64,",
    accounts: [account],
    chains: [chain],
    features: {
      "standard:connect": { connect: async () => ({ accounts: [account] }) },
      "solana:signMessage": { signMessage: () => [] },
      [signFeature]: { supportedTransactionVersions: [0], signTransaction: sign },
    },
  } as unknown as SolanaWallet;
}

const signAll = (...inputs: { transaction: Uint8Array }[]) =>
  inputs.map(({ transaction }) => {
    const signed = Uint8Array.from(transaction);
    signed.fill(7, 1, 65);
    return { signedTransaction: signed };
  });

test("only unsigned v0 transactions paid by the connected wallet are accepted", () => {
  const tx = unsigned();
  assert.deepEqual(readUnsignedTransaction(tx.toString("base64"), owner), Uint8Array.from(tx));
  assert.throws(() => readUnsignedTransaction(unsigned(new Uint8Array(32).fill(9)).toString("base64"), owner), WalletError);
  const signedAlready = unsigned();
  signedAlready[5] = 1;
  assert.throws(() => readUnsignedTransaction(signedAlready.toString("base64"), owner), WalletError);
  assert.throws(() => readUnsignedTransaction("not base64!", owner), WalletError);
});

test("every transaction is signed in one wallet request and returned in order", async () => {
  let calls = 0;
  const wallet = fixture((...inputs) => {
    calls++;
    return signAll(...inputs);
  });
  assert.equal(supportsWallet(wallet), true);
  const txs = [unsigned(publicKey, 18), unsigned(publicKey, 21)].map((t) => t.toString("base64"));
  const signed = await signTransactions(wallet, account, txs);
  assert.equal(calls, 1);
  assert.equal(signed.length, 2);
  signed.forEach((s, i) => {
    const bytes = Buffer.from(s, "base64");
    assert.equal(bytes[1], 7);
    assert.deepEqual(bytes.subarray(65), Buffer.from(txs[i], "base64").subarray(65));
  });
});

test("a wallet that alters the message or skips signing is rejected", async () => {
  const tx = unsigned().toString("base64");
  const altered = fixture((...inputs) =>
    signAll(...inputs).map(({ signedTransaction }) => {
      signedTransaction[100] ^= 1;
      return { signedTransaction };
    }),
  );
  await assert.rejects(signTransactions(altered, account, [tx]), WalletError);
  const unsignedBack = fixture((...inputs) => inputs.map(({ transaction }) => ({ signedTransaction: transaction })));
  await assert.rejects(signTransactions(unsignedBack, account, [tx]), WalletError);
  const short = fixture(() => []);
  await assert.rejects(signTransactions(short, account, [tx]), WalletError);
});
