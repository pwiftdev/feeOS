// Project wallet custody.
//
// Each permanent automation owns a fresh Solana keypair whose secret key is stored only as
// AES-256-GCM ciphertext (iv | tag | ciphertext), bound by AAD to the mint and address, and
// encrypted with the master key FEEOS_AUTOMATION_WALLET_KEY.
//
// OPERATOR WARNING: the master key MUST be backed up offline (for example two sealed paper or
// hardware copies held by different people) before any deployment is activated. Pump fee
// redirects are irreversible: if the master key is lost, every project wallet becomes
// unspendable and all future creator fees for those coins are permanently stuck.
// Never log, print or export the master key or any decrypted secret key.
//
// AUTOMATION_KEY_VERSION is stored per deployment (feeos_automations.key_version) so a future
// rotation, or a split between an encrypt-only provisioning key and a decrypt-capable worker
// key, can be introduced without ambiguity about which key protects which row.
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import { Keypair } from "@solana/web3.js";

export const AUTOMATION_KEY_VERSION = 1;

export function automationWallets(encoded: string) {
  const key = Buffer.from(encoded, "base64");
  if (key.length !== 32 || key.toString("base64") !== encoded)
    throw new Error("Automation requires a 32-byte base64 wallet encryption key");

  function context(mint: string, address: string) {
    return Buffer.from(`feeos:automation:v1:${mint}:${address}`, "utf8");
  }

  return {
    fingerprint: createHash("sha256").update(key).digest("hex"),
    keyVersion: AUTOMATION_KEY_VERSION,
    generate(mint: string) {
      const pair = Keypair.generate();
      const address = pair.publicKey.toBase58();
      const secret = pair.secretKey;
      try {
        const iv = randomBytes(12);
        const cipher = createCipheriv("aes-256-gcm", key, iv);
        cipher.setAAD(context(mint, address));
        const ciphertext = Buffer.concat([cipher.update(secret), cipher.final()]);
        const encryptedKey = Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64");
        return { address, encryptedKey };
      } finally {
        secret.fill(0);
      }
    },
    load(mint: string, address: string, encodedKey: string, keyVersion = AUTOMATION_KEY_VERSION) {
      if (keyVersion !== AUTOMATION_KEY_VERSION)
        throw new Error("Unsupported automation key version");
      const bytes = Buffer.from(encodedKey, "base64");
      if (bytes.length !== 92) throw new Error("Invalid encrypted project wallet");
      const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
      decipher.setAAD(context(mint, address));
      decipher.setAuthTag(bytes.subarray(12, 28));
      const plaintext = Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
      try {
        const pair = Keypair.fromSecretKey(Uint8Array.from(plaintext));
        if (pair.publicKey.toBase58() !== address)
          throw new Error("Project wallet address mismatch");
        return pair;
      } finally {
        plaintext.fill(0);
      }
    },
  };
}

export type AutomationWallets = ReturnType<typeof automationWallets>;
