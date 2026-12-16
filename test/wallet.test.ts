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

// Builds a one-signature v0 message: [payer, ...others], readonly programs last.
function message(keys: Uint8Array[], instructions: { program: number; accounts: number[]; data: number[] }[]) {
  return Buffer.concat([
    Buffer.from([1]),
    Buffer.alloc(64),
    Buffer.from([0x80, 1, 0, keys.length - 1, keys.length]),
    ...keys,
    Buffer.alloc(32, 19),
    Buffer.from([instructions.length]),
    ...instructions.map(({ program, accounts, data }) =>
      Buffer.from([program, accounts.length, ...accounts, data.length, ...data]),
    ),
    Buffer.from([0]),
  ]);
}

test("a wallet may add its own Lighthouse guard, but nothing else", async () => {
  const program = new Uint8Array(32).fill(30);
  const lighthouse = bs58.decode("L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95");
  const other = new Uint8Array(32).fill(31);
  const original = message([publicKey, program], [{ program: 1, accounts: [0], data: [4, 2] }]);
  const tx = original.toString("base64");

  // Guards before and after, as Phantom adds them: accepted.
  const guarded = message(
    [publicKey, program, lighthouse],
    [
      { program: 2, accounts: [0], data: [1] },
      { program: 1, accounts: [0], data: [4, 2] },
      { program: 2, accounts: [0], data: [2] },
    ],
  );
  const withGuard = fixture((...inputs) => inputs.map(() => ({ signedTransaction: Uint8Array.from(guarded.fill(7, 1, 65)) })));
  assert.equal((await signTransactions(withGuard, account, [tx])).length, 1);

  // Any other added program is rejected.
  const extra = message(
    [publicKey, program, other],
    [{ program: 1, accounts: [0], data: [4, 2] }, { program: 2, accounts: [0], data: [1] }],
  );
  const foreign = fixture((...inputs) => inputs.map(() => ({ signedTransaction: Uint8Array.from(extra.fill(7, 1, 65)) })));
  await assert.rejects(signTransactions(foreign, account, [tx]), WalletError);

  // A guard cannot hide a changed feeOS instruction.
  const changed = message(
    [publicKey, program, lighthouse],
    [{ program: 1, accounts: [0], data: [4, 3] }, { program: 2, accounts: [0], data: [1] }],
  );
  const tampered = fixture((...inputs) => inputs.map(() => ({ signedTransaction: Uint8Array.from(changed.fill(7, 1, 65)) })));
  await assert.rejects(signTransactions(tampered, account, [tx]), WalletError);

  // A missing feeOS instruction is rejected.
  const dropped = message([publicKey, program, lighthouse], [{ program: 2, accounts: [0], data: [1] }]);
  const missing = fixture((...inputs) => inputs.map(() => ({ signedTransaction: Uint8Array.from(dropped.fill(7, 1, 65)) })));
  await assert.rejects(signTransactions(missing, account, [tx]), WalletError);
});

test("a wallet may rewrite the compute budget, but still not the instructions feeOS built", async () => {
  const program = new Uint8Array(32).fill(30);
  const budget = bs58.decode("ComputeBudget111111111111111111111111111111");
  const original = message(
    [publicKey, budget, program],
    [{ program: 1, accounts: [], data: [2, 1, 0, 0, 0] }, { program: 2, accounts: [0], data: [9, 9] }],
  );
  const tx = original.toString("base64");
  const rewritten = message(
    [publicKey, budget, program],
    [
      { program: 1, accounts: [], data: [2, 9, 9, 9, 9] },
      { program: 1, accounts: [], data: [3, 5, 0, 0, 0, 0, 0, 0, 0] },
      { program: 2, accounts: [0], data: [9, 9] },
    ],
  );
  const adjusts = fixture((...inputs) => inputs.map(() => ({ signedTransaction: Uint8Array.from(rewritten.fill(7, 1, 65)) })));
  assert.equal((await signTransactions(adjusts, account, [tx])).length, 1);
  const tampered = message(
    [publicKey, budget, program],
    [{ program: 1, accounts: [], data: [2, 1, 0, 0, 0] }, { program: 2, accounts: [0], data: [9, 8] }],
  );
  const bad = fixture((...inputs) => inputs.map(() => ({ signedTransaction: Uint8Array.from(tampered.fill(7, 1, 65)) })));
  await assert.rejects(signTransactions(bad, account, [tx]), WalletError);
});
