import { createPrivateKey, sign } from "node:crypto";
import { open, readFile } from "node:fs/promises";
import { Keypair, VersionedTransaction } from "@solana/web3.js";
import bs58 from "bs58";
import { walletRecoveryMessage } from "../src/activation/service.ts";
import { needAddress } from "../src/api/http.ts";
import {
  readUnsignedPayout,
  verifySignedPayout,
} from "../src/payouts/receipt.ts";

async function loadKeypair(path: string) {
  const file = await open(path, "r");
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 4_096 || (stat.mode & 0o077) !== 0)
      throw new Error(
        "Provide a local keypair JSON file readable only by its owner",
      );
    const bytes: unknown = JSON.parse(await file.readFile("utf8"));
    if (
      !Array.isArray(bytes) ||
      bytes.length !== 64 ||
      bytes.some((byte) => !Number.isInteger(byte) || byte < 0 || byte > 255)
    )
      throw new Error("Invalid Solana keypair file");
    return Keypair.fromSecretKey(Uint8Array.from(bytes));
  } finally {
    await file.close();
  }
}

async function run([command, ...args]: string[]) {
  if (process.env.DYNO)
    throw new Error("Run local signing on the operator's trusted workstation");
  if (command === "prove-wallet" && args.length === 3) {
    const [mint, owner, path] = args;
    const projectMint = needAddress(mint).toBase58();
    const creator = needAddress(owner).toBase58();
    const wallet = await loadKeypair(path);
    const revenueWallet = wallet.publicKey.toBase58();
    const privateKey = createPrivateKey({
      format: "jwk",
      key: {
        kty: "OKP",
        crv: "Ed25519",
        x: wallet.publicKey.toBuffer().toString("base64url"),
        d: Buffer.from(wallet.secretKey.subarray(0, 32)).toString("base64url"),
      },
    });
    const proof = bs58.encode(
      sign(
        null,
        Buffer.from(walletRecoveryMessage(projectMint, creator, revenueWallet)),
        privateKey,
      ),
    );
    return { revenueWallet, proof };
  }
  if (command === "sign" && (args.length === 2 || args.length === 3)) {
    const [path, ...keyPaths] = args;
    const { unsignedTransactionBase64 } = JSON.parse(
      await readFile(path, "utf8"),
    );
    if (typeof unsignedTransactionBase64 !== "string")
      throw new Error(
        "Provide a reviewed feeOS unsigned transaction JSON file",
      );
    const message = readUnsignedPayout(unsignedTransactionBase64);
    const expected = message.staticAccountKeys.slice(
      0,
      message.header.numRequiredSignatures,
    );
    const signers = await Promise.all(keyPaths.map(loadKeypair));
    if (
      signers.length !== expected.length ||
      expected.some(
        (address) => !signers.some((key) => key.publicKey.equals(address)),
      )
    )
      throw new Error("Local keys do not match every expected signer");
    const transaction = new VersionedTransaction(message);
    transaction.sign(signers);
    const signedTransactionBase64 = Buffer.from(
      transaction.serialize(),
    ).toString("base64");
    const signature = verifySignedPayout(
      unsignedTransactionBase64,
      signedTransactionBase64,
    );
    return { signature, signedTransactionBase64 };
  }
  throw new Error(
    "Use prove-wallet <mint> <creator> <keypair> or sign <reviewed-json> <payer-keypair> [wallet-keypair]",
  );
}

try {
  console.log(JSON.stringify(await run(process.argv.slice(2)), null, 2));
} catch (error) {
  console.error(
    error instanceof Error ? error.message : "Local signing failed",
  );
  process.exitCode = 1;
}
