import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  Keypair,
  SystemProgram,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import { walletRecoveryMessage } from "../src/activation/service.ts";
import { verifySignedPayout } from "../src/payouts/receipt.ts";
import { verifyEd25519Signature } from "../src/solana/signatures.ts";

const script = new URL("../scripts/fees-offline.ts", import.meta.url);

function cli(...args: string[]) {
  return spawnSync(
    process.execPath,
    ["--no-addons", script.pathname, ...args],
    {
      encoding: "utf8",
      env: { ...process.env, DYNO: "" },
    },
  );
}

test("offline signer can prove a dedicated wallet and sign only the prepared payer and wallet message", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "feeos-sign-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const mint = Keypair.generate().publicKey;
  const payer = Keypair.generate();
  const wallet = Keypair.generate();
  const destination = Keypair.generate().publicKey;
  const payerPath = join(directory, "payer.json");
  const walletPath = join(directory, "wallet.json");
  const exposed = join(directory, "exposed.json");
  await Promise.all([
    writeFile(payerPath, JSON.stringify(Array.from(payer.secretKey)), {
      mode: 0o600,
    }),
    writeFile(walletPath, JSON.stringify(Array.from(wallet.secretKey)), {
      mode: 0o600,
    }),
    writeFile(exposed, JSON.stringify(Array.from(wallet.secretKey)), {
      mode: 0o644,
    }),
  ]);

  const proofOutput = cli(
    "prove-wallet",
    mint.toBase58(),
    payer.publicKey.toBase58(),
    walletPath,
  );
  assert.equal(proofOutput.status, 0, proofOutput.stderr);
  const { revenueWallet, proof } = JSON.parse(proofOutput.stdout);
  assert.equal(revenueWallet, wallet.publicKey.toBase58());
  assert(
    verifyEd25519Signature(
      wallet.publicKey,
      proof,
      Buffer.from(
        walletRecoveryMessage(
          mint.toBase58(),
          payer.publicKey.toBase58(),
          revenueWallet,
        ),
      ),
    ),
  );
  const insecure = cli(
    "prove-wallet",
    mint.toBase58(),
    payer.publicKey.toBase58(),
    exposed,
  );
  assert.notEqual(insecure.status, 0);
  assert.match(insecure.stderr, /readable only by its owner/);

  const message = new TransactionMessage({
    payerKey: payer.publicKey,
    recentBlockhash: Keypair.generate().publicKey.toBase58(),
    instructions: [
      SystemProgram.transfer({
        fromPubkey: wallet.publicKey,
        toPubkey: destination,
        lamports: 5n,
      }),
    ],
  }).compileToV0Message();
  const unsignedTransactionBase64 = Buffer.from(
    new VersionedTransaction(message).serialize(),
  ).toString("base64");
  const input = join(directory, "unsigned.json");
  await writeFile(input, JSON.stringify({ unsignedTransactionBase64 }));
  assert.notEqual(cli("sign", input, payerPath).status, 0);
  const signed = cli("sign", input, payerPath, walletPath);
  assert.equal(signed.status, 0, signed.stderr);
  const output = JSON.parse(signed.stdout);
  assert.equal(
    verifySignedPayout(
      unsignedTransactionBase64,
      output.signedTransactionBase64,
    ),
    output.signature,
  );
});
