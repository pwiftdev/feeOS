import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";
import { ED25519_TORSION_SUBGROUP } from "@noble/curves/ed25519";
import { PublicKey } from "@solana/web3.js";
import bs58 from "bs58";
import {
  AuthError,
  createWalletAuth,
  type AuthChallenge,
  type AuthSession,
  type AuthStore,
} from "../src/auth/service.ts";

const origin = "https://app.feeos.example";
const initialTime = new Date("2026-12-14T13:00:00.000Z").getTime();
const invalidProof = { name: "AuthError", code: "invalid_wallet_proof" };

function signatory() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const compressed = publicKey.export({ format: "jwk" }).x;
  assert(compressed);
  return {
    wallet: bs58.encode(Buffer.from(compressed, "base64url")),
    sign: (message: string) =>
      bs58.encode(sign(null, Buffer.from(message, "utf8"), privateKey)),
  };
}

function fixture() {
  const challenges = new Map<string, AuthChallenge>();
  const consumed = new Set<string>();
  const sessions = new Map<string, AuthSession>();
  let time = initialTime;
  const now = () => new Date(time);
  const store: AuthStore = {
    async insertChallenge(challenge) {
      challenges.set(challenge.id, challenge);
    },
    async findChallenge(id) {
      return challenges.get(id) ?? null;
    },
    async consumeChallengeAndCreateSession(id, session, at) {
      const challenge = challenges.get(id);
      if (
        !challenge ||
        challenge.wallet !== session.wallet ||
        challenge.expiresAt <= at ||
        consumed.has(id)
      )
        return false;
      consumed.add(id);
      sessions.set(session.tokenHash, session);
      return true;
    },
    async findSession(hash, at) {
      const session = sessions.get(hash);
      return session && session.expiresAt > at ? session : null;
    },
    async deleteSession(hash) {
      sessions.delete(hash);
    },
  };
  return {
    advance: (milliseconds: number) => {
      time += milliseconds;
    },
    store,
    now,
    auth: createWalletAuth({ origin, store, now }),
    challenges,
    sessions,
  };
}

test("SIWS challenge binds the canonical wallet, site and mainnet and creates a hashed session", async () => {
  const { auth, challenges, sessions } = fixture();
  const { wallet, sign } = signatory();
  const challenge = await auth.issueChallenge(wallet);
  const next = await auth.issueChallenge(wallet);
  assert.notEqual(challenge.challengeId, next.challengeId);
  assert.notEqual(challenge.signInInput.nonce, next.signInInput.nonce);
  assert.match(challenge.signInInput.nonce, /^[0-9a-f]{32}$/);
  assert.equal(
    challenge.message,
    `app.feeos.example wants you to sign in with your Solana account:\n${wallet}\n\nSign in to feeOS.\n\nURI: ${origin}\nVersion: 1\nChain ID: solana:mainnet\nNonce: ${challenge.signInInput.nonce}\nIssued At: 2026-12-14T13:00:00.000Z\nExpiration Time: 2026-12-14T13:05:00.000Z`,
  );
  assert.equal(challenges.get(challenge.challengeId)?.wallet, wallet);

  const result = await auth.verifyChallenge({
    challengeId: challenge.challengeId,
    wallet,
    signature: sign(challenge.message),
  });
  assert.equal(result.wallet, wallet);
  assert.equal(result.expiresAt.toISOString(), "2026-12-15T13:00:00.000Z");
  assert.match(result.token, /^[a-zA-Z0-9_-]{43}$/);
  const hash = createHash("sha256").update(result.token).digest("hex");
  assert(sessions.has(hash));
  assert(!JSON.stringify([...sessions]).includes(result.token));
  assert.deepEqual(await auth.getSession(result.token), {
    wallet,
    expiresAt: result.expiresAt,
  });
  assert.equal(await auth.getSession(`${result.token}\n`), null);
  await auth.revokeSession(result.token);
  assert.equal(await auth.getSession(result.token), null);
});

test("wrong wallets, altered SIWS fields, and malformed signatures cannot use a challenge", async () => {
  const { auth, sessions, store, now } = fixture();
  const intended = signatory();
  const unrelated = signatory();
  const { challengeId, message } = await auth.issueChallenge(intended.wallet);
  await assert.rejects(
    auth.verifyChallenge({
      challengeId,
      wallet: unrelated.wallet,
      signature: unrelated.sign(message),
    }),
    invalidProof,
  );
  const proof = { challengeId, wallet: intended.wallet };
  for (const altered of [
    message.replace(origin, "https://other.example"),
    message.replace("app.feeos.example", "other.example"),
    message.replace("solana:mainnet", "solana:devnet"),
    `${message}\n`,
  ]) {
    await assert.rejects(
      auth.verifyChallenge({ ...proof, signature: intended.sign(altered) }),
      invalidProof,
    );
  }
  await assert.rejects(
    auth.verifyChallenge({ ...proof, signature: "not a base58 signature" }),
    invalidProof,
  );
  const foreignSite = createWalletAuth({
    origin: "https://other.example",
    store,
    now,
  });
  await assert.rejects(
    foreignSite.verifyChallenge({
      ...proof,
      signature: intended.sign(message),
    }),
    invalidProof,
  );
  assert.equal(sessions.size, 0);
  assert.equal(
    (
      await auth.verifyChallenge({
        ...proof,
        signature: intended.sign(message),
      })
    ).wallet,
    intended.wallet,
  );
});

test("system, off-curve and small-order addresses cannot request challenges", async () => {
  const { auth } = fixture();
  const { wallet } = signatory();
  const [pda] = PublicKey.findProgramAddressSync(
    [Buffer.from("fixture")],
    new PublicKey(wallet),
  );
  for (const address of [
    pda.toBase58(),
    PublicKey.default.toBase58(),
    ...ED25519_TORSION_SUBGROUP.map((key) =>
      new PublicKey(Buffer.from(key, "hex")).toBase58(),
    ),
    "not a wallet",
    `${wallet}\n`,
  ]) {
    await assert.rejects(auth.issueChallenge(address), {
      name: "AuthError",
      code: "invalid_wallet",
    });
  }
});

test("expired challenges and expired sessions are rejected at their deadlines", async () => {
  const { auth, advance, sessions } = fixture();
  const { wallet, sign } = signatory();
  const expired = await auth.issueChallenge(wallet);
  advance(5 * 60 * 1000);
  await assert.rejects(
    auth.verifyChallenge({
      challengeId: expired.challengeId,
      wallet,
      signature: sign(expired.message),
    }),
    invalidProof,
  );
  assert.equal(sessions.size, 0);
  const fresh = await auth.issueChallenge(wallet);
  const session = await auth.verifyChallenge({
    challengeId: fresh.challengeId,
    wallet,
    signature: sign(fresh.message),
  });
  advance(24 * 60 * 60 * 1000);
  assert.equal(await auth.getSession(session.token), null);
});

test("a simultaneous valid replay creates exactly one session", async () => {
  const { auth, sessions } = fixture();
  const { wallet, sign } = signatory();
  const { challengeId, message } = await auth.issueChallenge(wallet);
  const proof = { challengeId, wallet, signature: sign(message) };
  const results = await Promise.allSettled([
    auth.verifyChallenge(proof),
    auth.verifyChallenge(proof),
  ]);
  assert.equal(
    results.filter(({ status }) => status === "fulfilled").length,
    1,
  );
  const rejected = results.find(({ status }) => status === "rejected");
  assert(
    rejected?.status === "rejected" && rejected.reason instanceof AuthError,
  );
  assert.equal(rejected.reason.code, "invalid_wallet_proof");
  assert.equal(sessions.size, 1);
  await assert.rejects(auth.verifyChallenge(proof), invalidProof);
});

test("a session write failure never returns a token and a committed challenge cannot be replayed", async () => {
  const { auth, sessions, store } = fixture();
  const { wallet, sign } = signatory();
  const { challengeId, message } = await auth.issueChallenge(wallet);
  const proof = { challengeId, wallet, signature: sign(message) };
  const consume = store.consumeChallengeAndCreateSession;
  store.consumeChallengeAndCreateSession = async (...args) => {
    assert(await consume(...args));
    throw new Error("connection failed before acknowledgement");
  };
  await assert.rejects(auth.verifyChallenge(proof), /connection failed/);
  assert.equal(sessions.size, 1);
  store.consumeChallengeAndCreateSession = consume;
  await assert.rejects(auth.verifyChallenge(proof), invalidProof);
  const next = await auth.issueChallenge(wallet);
  assert.equal(
    (
      await auth.verifyChallenge({
        ...proof,
        challengeId: next.challengeId,
        signature: sign(next.message),
      })
    ).wallet,
    wallet,
  );
});

test("sign-in origins are pinned to an HTTPS origin or a local loopback", () => {
  const { store } = fixture();
  assert.equal(
    createWalletAuth({ origin: `${origin}/`, store }).origin,
    origin,
  );
  assert.equal(
    createWalletAuth({ origin: "http://127.0.0.1:3100", store }).origin,
    "http://127.0.0.1:3100",
  );
  for (const invalid of [
    "http://app.feeos.example",
    `${origin}/path`,
    `${origin}?parameter=1`,
    "https://user:pass@app.feeos.example",
  ]) {
    assert.throws(
      () => createWalletAuth({ origin: invalid, store }),
      /configured HTTPS origin/,
    );
  }
});
