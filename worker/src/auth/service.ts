import { createHash, randomBytes, randomUUID } from "node:crypto";
import { PublicKey } from "@solana/web3.js";
import {
  isEd25519WalletKey,
  verifyEd25519Signature,
} from "../solana/signatures.ts";

export interface AuthChallenge {
  id: string;
  wallet: string;
  nonce: string;
  issuedAt: Date;
  expiresAt: Date;
}

export interface AuthSession {
  tokenHash: string;
  wallet: string;
  expiresAt: Date;
}

export interface AuthStore {
  insertChallenge(challenge: AuthChallenge): Promise<void>;
  findChallenge(id: string): Promise<AuthChallenge | null>;
  // Match the wallet and consume a fresh challenge atomically with the session insert.
  consumeChallengeAndCreateSession(
    challengeId: string,
    session: AuthSession,
    now: Date,
  ): Promise<boolean>;
  findSession(tokenHash: string, now: Date): Promise<AuthSession | null>;
  deleteSession(tokenHash: string): Promise<void>;
}

export class AuthError extends Error {
  readonly code: "invalid_wallet" | "invalid_wallet_proof";

  constructor(code: AuthError["code"]) {
    super(
      code === "invalid_wallet"
        ? "Enter a valid Solana wallet address"
        : "Wallet sign-in could not be verified",
    );
    this.name = "AuthError";
    this.code = code;
  }
}

interface WalletAuthOptions {
  origin: string;
  store: AuthStore;
  now?: () => Date;
}

interface WalletProof {
  challengeId: string;
  wallet: string;
  signature: string;
}

const CHALLENGE_TTL = 5 * 60 * 1000;
const SESSION_TTL = 24 * 60 * 60 * 1000;
const WALLET_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const CHALLENGE_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SESSION_TOKEN = /^[a-zA-Z0-9_-]{43}$/;

function signInOrigin(value: string) {
  const url = new URL(value);
  const loopback =
    url.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    (url.protocol !== "https:" && !loopback) ||
    (value !== url.origin && value !== `${url.origin}/`)
  ) {
    throw new Error(
      "Wallet sign-in requires a configured HTTPS origin or a loopback HTTP origin",
    );
  }
  return url;
}

function walletKey(wallet: string) {
  if (typeof wallet !== "string" || !WALLET_ADDRESS.test(wallet)) return null;
  try {
    const key = new PublicKey(wallet);
    if (key.toBase58() !== wallet || !isEd25519WalletKey(key)) return null;
    return key;
  } catch {
    return null;
  }
}

function signInChallenge(origin: URL, challenge: AuthChallenge) {
  const signInInput = {
    domain: origin.host,
    address: challenge.wallet,
    statement: "Sign in to feeOS.",
    uri: origin.origin,
    version: "1",
    chainId: "solana:mainnet",
    nonce: challenge.nonce,
    issuedAt: challenge.issuedAt.toISOString(),
    expirationTime: challenge.expiresAt.toISOString(),
  } as const;
  const message = [
    `${signInInput.domain} wants you to sign in with your Solana account:`,
    signInInput.address,
    "",
    signInInput.statement,
    "",
    `URI: ${signInInput.uri}`,
    `Version: ${signInInput.version}`,
    `Chain ID: ${signInInput.chainId}`,
    `Nonce: ${signInInput.nonce}`,
    `Issued At: ${signInInput.issuedAt}`,
    `Expiration Time: ${signInInput.expirationTime}`,
  ].join("\n");
  return { challengeId: challenge.id, message, signInInput };
}

function sessionHash(token: string) {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function isSessionToken(token: string) {
  return (
    typeof token === "string" &&
    token.length === 43 &&
    SESSION_TOKEN.test(token)
  );
}

export function createWalletAuth({
  origin,
  store,
  now = () => new Date(),
}: WalletAuthOptions) {
  const app = signInOrigin(origin);

  async function issueChallenge(wallet: string) {
    if (!walletKey(wallet)) throw new AuthError("invalid_wallet");
    const issuedAt = now();
    const challenge = {
      id: randomUUID(),
      wallet,
      nonce: randomBytes(16).toString("hex"),
      issuedAt,
      expiresAt: new Date(issuedAt.getTime() + CHALLENGE_TTL),
    };
    await store.insertChallenge(challenge);
    return signInChallenge(app, challenge);
  }

  async function verifyChallenge({
    challengeId,
    wallet,
    signature,
  }: WalletProof) {
    const key = walletKey(wallet);
    if (
      !key ||
      typeof challengeId !== "string" ||
      challengeId.length !== 36 ||
      !CHALLENGE_ID.test(challengeId)
    )
      throw new AuthError("invalid_wallet_proof");
    const challenge = await store.findChallenge(challengeId);
    const currentTime = now();
    if (
      !challenge ||
      challenge.id !== challengeId ||
      challenge.wallet !== wallet ||
      !(
        challenge.issuedAt <= currentTime && currentTime < challenge.expiresAt
      ) ||
      !verifyEd25519Signature(
        key,
        signature,
        Buffer.from(signInChallenge(app, challenge).message, "utf8"),
      )
    ) {
      throw new AuthError("invalid_wallet_proof");
    }

    const verifiedAt = now();
    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(verifiedAt.getTime() + SESSION_TTL);
    const session = { tokenHash: sessionHash(token), wallet, expiresAt };
    if (
      !(await store.consumeChallengeAndCreateSession(
        challengeId,
        session,
        verifiedAt,
      ))
    ) {
      throw new AuthError("invalid_wallet_proof");
    }
    return { token, wallet, expiresAt };
  }

  async function getSession(token: string) {
    if (!isSessionToken(token)) return null;
    const tokenHash = sessionHash(token);
    const session = await store.findSession(tokenHash, now());
    return session &&
      session.tokenHash === tokenHash &&
      session.expiresAt > now()
      ? { wallet: session.wallet, expiresAt: session.expiresAt }
      : null;
  }

  async function revokeSession(token: string) {
    if (isSessionToken(token)) await store.deleteSession(sessionHash(token));
  }

  return {
    origin: app.origin,
    issueChallenge,
    verifyChallenge,
    getSession,
    revokeSession,
  };
}
