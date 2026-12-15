import { createPublicKey, verify } from "node:crypto";
import { ed25519 } from "@noble/curves/ed25519";
import type { PublicKey } from "@solana/web3.js";
import bs58 from "bs58";

export function isEd25519WalletKey(key: PublicKey): boolean {
  try {
    const point = ed25519.Point.fromBytes(key.toBytes());
    return !point.equals(ed25519.Point.ZERO) && point.isTorsionFree();
  } catch {
    return false;
  }
}

export function verifyEd25519Signature(
  wallet: PublicKey,
  signature: string,
  message: Uint8Array,
): boolean {
  if (
    typeof signature !== "string" ||
    signature.length < 64 ||
    signature.length > 88
  )
    return false;
  const signed = bs58.decodeUnsafe(signature);
  if (signed?.length !== 64 || !isEd25519WalletKey(wallet)) return false;
  const publicKey = createPublicKey({
    format: "jwk",
    key: {
      kty: "OKP",
      crv: "Ed25519",
      x: wallet.toBuffer().toString("base64url"),
    },
  });
  return verify(null, message, publicKey, signed);
}
