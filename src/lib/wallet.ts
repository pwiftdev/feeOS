import type { getWallets } from "@wallet-standard/app";
import bs58 from "bs58";
import type { Challenge } from "./api.ts";

type WalletRegistry = ReturnType<typeof getWallets>;
export type SolanaWallet = ReturnType<WalletRegistry["get"]>[number];
export type SolanaAccount = SolanaWallet["accounts"][number];

const MAINNET = "solana:mainnet" as const;
const SIGN_MESSAGE = "solana:signMessage";
const SIGN_TRANSACTION = "solana:signTransaction";

interface ConnectFeature {
  connect(input?: { silent?: boolean }): Promise<{ accounts: readonly SolanaAccount[] }>;
}
interface DisconnectFeature {
  disconnect(): Promise<void>;
}
interface SignMessageFeature {
  signMessage(input: { account: SolanaAccount; message: Uint8Array }): Promise<
    readonly { signedMessage: Uint8Array; signature: Uint8Array; signatureType?: string }[]
  >;
}
interface SignTransactionFeature {
  supportedTransactionVersions: readonly ("legacy" | 0)[];
  signTransaction(
    ...inputs: { account: SolanaAccount; chain: typeof MAINNET; transaction: Uint8Array }[]
  ): Promise<readonly { signedTransaction: Uint8Array }[]>;
}

export class WalletError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WalletError";
  }
}

function feature<T>(wallet: SolanaWallet, name: `${string}:${string}`, method: string) {
  const value = wallet.features[name];
  return value &&
    typeof value === "object" &&
    typeof (value as Record<string, unknown>)[method] === "function"
    ? (value as T)
    : null;
}

function signTransactionFeature(wallet: SolanaWallet) {
  const value = feature<SignTransactionFeature>(wallet, SIGN_TRANSACTION, "signTransaction");
  return value?.supportedTransactionVersions?.includes(0) ? value : null;
}

export function supportsWallet(wallet: SolanaWallet) {
  return (
    wallet.chains.includes(MAINNET) &&
    !!feature(wallet, "standard:connect", "connect") &&
    !!feature(wallet, SIGN_MESSAGE, "signMessage") &&
    !!signTransactionFeature(wallet)
  );
}

export function usableAccounts(accounts: readonly SolanaAccount[]) {
  return accounts.filter(
    (account) =>
      account.chains.includes(MAINNET) &&
      account.features.includes(SIGN_MESSAGE) &&
      account.features.includes(SIGN_TRANSACTION) &&
      account.publicKey.length === 32 &&
      bs58.encode(Uint8Array.from(account.publicKey)) === account.address,
  );
}

export async function connectWallet(wallet: SolanaWallet, silent = false) {
  const connect = feature<ConnectFeature>(wallet, "standard:connect", "connect");
  if (!connect || !supportsWallet(wallet))
    throw new WalletError("Choose a Solana wallet that can sign messages and transactions.");
  const { accounts } = await connect.connect(silent ? { silent: true } : undefined);
  const usable = usableAccounts(accounts);
  if (!usable.length && !silent)
    throw new WalletError("This wallet did not share a mainnet account that can sign.");
  return usable;
}

export async function disconnectWallet(wallet: SolanaWallet) {
  await feature<DisconnectFeature>(wallet, "standard:disconnect", "disconnect")
    ?.disconnect()
    .catch(() => undefined);
}

export function watchAccounts(
  wallet: SolanaWallet,
  onChange: (accounts: readonly SolanaAccount[]) => void,
) {
  const events = feature<{
    on(event: "change", listener: (event: { accounts?: readonly SolanaAccount[] }) => void): () => void;
  }>(wallet, "standard:events", "on");
  return events?.on("change", (event) => {
    if (event.accounts) onChange(usableAccounts(event.accounts));
  });
}

function issuedAt(value: string) {
  if (typeof value !== "string") return NaN;
  const stamp = Date.parse(value);
  return Number.isFinite(stamp) && new Date(stamp).toISOString() === value ? stamp : NaN;
}

// Rebuilds the Sign In With Solana message locally so the wallet never signs
// text other than a sign-in for this site and this account.
export function verifiedChallengeMessage(challenge: Challenge, wallet: string, origin: string) {
  const fields = challenge.signInInput;
  if (
    !fields ||
    typeof challenge.challengeId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(challenge.challengeId)
  )
    throw new WalletError("The server returned an invalid sign-in challenge.");
  const { domain, address, statement, uri, version, chainId, nonce, issuedAt: start, expirationTime } = fields;
  const duration = issuedAt(expirationTime) - issuedAt(start);
  const expected = [
    `${domain} wants you to sign in with your Solana account:`,
    address,
    "",
    statement,
    "",
    `URI: ${uri}`,
    `Version: ${version}`,
    `Chain ID: ${chainId}`,
    `Nonce: ${nonce}`,
    `Issued At: ${start}`,
    `Expiration Time: ${expirationTime}`,
  ].join("\n");
  if (
    domain !== new URL(origin).host ||
    address !== wallet ||
    statement !== "Sign in to feeOS." ||
    uri !== origin ||
    version !== "1" ||
    chainId !== MAINNET ||
    typeof nonce !== "string" ||
    !/^[0-9a-f]{32}$/.test(nonce) ||
    !(duration > 0 && duration <= 5 * 60 * 1000) ||
    challenge.message !== expected
  )
    throw new WalletError("The sign-in request does not match this site or wallet.");
  return new TextEncoder().encode(expected);
}

export async function signChallenge(
  wallet: SolanaWallet,
  account: SolanaAccount,
  challenge: Challenge,
  origin: string,
) {
  const signer = feature<SignMessageFeature>(wallet, SIGN_MESSAGE, "signMessage");
  if (!signer || !usableAccounts([account]).length)
    throw new WalletError("This Solana account cannot sign messages.");
  const message = verifiedChallengeMessage(challenge, account.address, origin);
  const expected = message.slice();
  const [result] = await signer.signMessage({ account, message });
  if (
    !result ||
    (result.signatureType && result.signatureType !== "ed25519") ||
    result.signature.length !== 64 ||
    result.signedMessage.length !== expected.length ||
    !expected.every((byte, index) => byte === result.signedMessage[index])
  )
    throw new WalletError("The wallet signed a different message. Try signing in again.");
  return bs58.encode(result.signature);
}

function fromBase64(value: string) {
  const raw = atob(value);
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

function toBase64(bytes: Uint8Array) {
  let raw = "";
  for (const byte of bytes) raw += String.fromCharCode(byte);
  return btoa(raw);
}

// Checks an unsigned feeOS transaction: one v0 signature slot, empty, paid by `payer`.
export function readUnsignedTransaction(base64: string, payer: string) {
  const key = bs58.decodeUnsafe(payer);
  let bytes: Uint8Array;
  try {
    if (base64.length > 1644) throw new Error();
    bytes = fromBase64(base64);
    if (toBase64(bytes) !== base64) throw new Error();
  } catch {
    throw new WalletError("The server returned an invalid transaction.");
  }
  const messageStart = 65;
  const keyCount = bytes[messageStart + 4];
  const payerOffset = messageStart + 5;
  if (
    key?.length !== 32 ||
    bytes.length > 1232 ||
    bytes[0] !== 1 ||
    bytes.slice(1, messageStart).some((byte) => byte !== 0) ||
    bytes[messageStart] !== 0x80 ||
    bytes[messageStart + 1] !== 1 ||
    !keyCount ||
    bytes.length < payerOffset + keyCount * 32 + 34 ||
    !key.every((byte, index) => byte === bytes[payerOffset + index])
  )
    throw new WalletError("A transaction does not match your connected wallet.");
  return bytes;
}

// Programs a wallet may add on its own. Lighthouse guards (added by Phantom and Solflare) only
// assert account state and cannot move funds; compute budget instructions only set the fee.
const LIGHTHOUSE = "L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95";
const COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111";

interface ParsedMessage {
  signers: number;
  keys: string[];
  blockhash: string;
  instructions: { program: string; accounts: string[]; data: string }[];
  lookups: string;
}

function shortvec(bytes: Uint8Array, at: number): [number, number] {
  let value = 0;
  for (let i = 0; i < 3; i++) {
    const byte = bytes[at + i];
    if (byte === undefined) throw new Error("truncated");
    value |= (byte & 0x7f) << (7 * i);
    if ((byte & 0x80) === 0) return [value, at + i + 1];
  }
  throw new Error("invalid length");
}

// Reads a v0 message (the bytes after the signatures) into comparable parts.
export function parseV0Message(bytes: Uint8Array, start: number): ParsedMessage {
  let at = start;
  if (bytes[at++] !== 0x80) throw new Error("not v0");
  const signers = bytes[at];
  at += 3;
  let count: number;
  [count, at] = shortvec(bytes, at);
  const keys: string[] = [];
  for (let i = 0; i < count; i++, at += 32) {
    if (at + 32 > bytes.length) throw new Error("truncated");
    keys.push(bs58.encode(bytes.slice(at, at + 32)));
  }
  const blockhash = bs58.encode(bytes.slice(at, at + 32));
  at += 32;
  let instructionCount: number;
  [instructionCount, at] = shortvec(bytes, at);
  const instructions: ParsedMessage["instructions"] = [];
  for (let i = 0; i < instructionCount; i++) {
    const program = bytes[at++];
    let accountCount: number;
    [accountCount, at] = shortvec(bytes, at);
    const accounts = Array.from(bytes.slice(at, at + accountCount), (index) => keys[index] ?? `lookup:${index}`);
    at += accountCount;
    let dataLength: number;
    [dataLength, at] = shortvec(bytes, at);
    if (at + dataLength > bytes.length || keys[program] === undefined) throw new Error("truncated");
    const data = Array.from(bytes.slice(at, at + dataLength), (byte) => byte.toString(16).padStart(2, "0")).join("");
    at += dataLength;
    instructions.push({ program: keys[program], accounts, data });
  }
  const lookups = Array.from(bytes.slice(at), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return { signers, keys, blockhash, instructions, lookups };
}

// True when `signed` is the transaction feeOS built, signed, with at most the guard and fee
// settings a wallet adds or rewrites. Every other feeOS instruction must be unchanged, in order.
export function sameTransaction(original: Uint8Array, signed: Uint8Array) {
  if (original.slice(65).every((byte, i) => byte === signed[65 + i]) && signed.length === original.length) return true;
  try {
    const before = parseV0Message(original, 65);
    const after = parseV0Message(signed, 65);
    // Instructions that use lookup tables cannot be compared by key; they must match exactly.
    if (before.lookups !== "00" || after.lookups !== "00") return false;
    if (
      after.signers !== before.signers ||
      after.keys[0] !== before.keys[0] ||
      after.blockhash !== before.blockhash ||
      before.keys.slice(0, before.signers).some((key, index) => after.keys[index] !== key)
    )
      return false;
    // Compute budget instructions only set the compute limit and priority fee, which wallets
    // routinely rewrite for the user. Lighthouse guards only assert state. Neither can move funds.
    const wallets = new Set([LIGHTHOUSE, COMPUTE_BUDGET]);
    const kept = after.instructions.filter((instruction) => !wallets.has(instruction.program));
    const expected = before.instructions.filter((instruction) => instruction.program !== COMPUTE_BUDGET);
    return (
      kept.length === expected.length &&
      kept.every(
        (instruction, index) =>
          instruction.program === expected[index].program &&
          instruction.data === expected[index].data &&
          instruction.accounts.join(",") === expected[index].accounts.join(","),
      )
    );
  } catch {
    return false;
  }
}

// Signs every transaction in one wallet prompt and checks the wallet changed nothing but the signature
// and the guard instructions it may add for its own protection.
export async function signTransactions(
  wallet: SolanaWallet,
  account: SolanaAccount,
  unsigned: readonly string[],
) {
  const signer = signTransactionFeature(wallet);
  if (!signer || !usableAccounts([account]).length)
    throw new WalletError("This wallet cannot sign Solana v0 transactions.");
  const packets = unsigned.map((tx) => readUnsignedTransaction(tx, account.address));
  const results = await signer.signTransaction(
    ...packets.map((transaction) => ({ account, chain: MAINNET, transaction: transaction.slice() })),
  );
  if (results.length !== packets.length)
    throw new WalletError("The wallet did not sign every transaction.");
  return results.map(({ signedTransaction }, index) => {
    const original = packets[index];
    if (
      signedTransaction.length > 1232 ||
      signedTransaction[0] !== 1 ||
      signedTransaction.slice(1, 65).every((byte) => byte === 0) ||
      !sameTransaction(original, signedTransaction)
    ) {
      try {
        const sent = parseV0Message(original, 65).instructions.map((item) => item.program);
        const back = parseV0Message(signedTransaction, 65).instructions.map((item) => item.program);
        console.warn("feeOS: wallet changed a transaction", { sent, back });
      } catch {
        console.warn("feeOS: wallet returned an unreadable transaction");
      }
      throw new WalletError(
        "Your wallet changed a transaction before signing it. Nothing was sent; try again or use another wallet.",
      );
    }
    return toBase64(signedTransaction);
  });
}
