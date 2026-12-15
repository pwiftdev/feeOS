import type { getWallets } from "@wallet-standard/app";
import bs58 from "bs58";
import type { PilotChallenge } from "./api.ts";

type WalletRegistry = ReturnType<typeof getWallets>;
export type PilotWallet = ReturnType<WalletRegistry["get"]>[number];
export type PilotAccount = PilotWallet["accounts"][number];

const MAINNET = "solana:mainnet";
const SIGN_MESSAGE = "solana:signMessage";
const SIGN_AND_SEND = "solana:signAndSendTransaction";

interface ConnectFeature {
  connect(): Promise<{ accounts: readonly PilotAccount[] }>;
}

interface SignMessageFeature {
  signMessage(input: { account: PilotAccount; message: Uint8Array }): Promise<
    readonly {
      signedMessage: Uint8Array;
      signature: Uint8Array;
      signatureType?: string;
    }[]
  >;
}

interface SignAndSendFeature {
  supportedTransactionVersions: readonly ("legacy" | 0)[];
  signAndSendTransaction(input: {
    account: PilotAccount;
    chain: typeof MAINNET;
    transaction: Uint8Array;
    options: {
      commitment: "confirmed";
      preflightCommitment: "confirmed";
      skipPreflight: false;
    };
  }): Promise<readonly { signature: Uint8Array }[]>;
}

function methodOnFeature(
  wallet: PilotWallet,
  feature: `${string}:${string}`,
  method: string,
) {
  const value = wallet.features[feature];
  return value &&
    typeof value === "object" &&
    typeof (value as Record<string, unknown>)[method] === "function"
    ? value
    : null;
}

export class PilotWalletError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PilotWalletError";
  }
}

export function supportsPilot(wallet: PilotWallet) {
  return (
    wallet.chains.includes(MAINNET) &&
    !!methodOnFeature(wallet, "standard:connect", "connect") &&
    !!methodOnFeature(wallet, SIGN_MESSAGE, "signMessage")
  );
}

function signAndSendFeature(wallet: PilotWallet) {
  const feature = methodOnFeature(
    wallet,
    SIGN_AND_SEND,
    "signAndSendTransaction",
  ) as SignAndSendFeature | null;
  return feature?.supportedTransactionVersions?.includes(0) ? feature : null;
}

export function supportsPilotSending(wallet: PilotWallet) {
  return supportsPilot(wallet) && !!signAndSendFeature(wallet);
}

export function supportedAccounts(accounts: readonly PilotAccount[]) {
  return accounts.filter(
    (account) =>
      account.chains.includes(MAINNET) &&
      account.features.includes(SIGN_MESSAGE) &&
      account.publicKey.length === 32 &&
      bs58.encode(Uint8Array.from(account.publicKey)) === account.address,
  );
}

export async function connectPilotWallet(wallet: PilotWallet) {
  const feature = methodOnFeature(
    wallet,
    "standard:connect",
    "connect",
  ) as ConnectFeature | null;
  if (!feature || !supportsPilot(wallet))
    throw new PilotWalletError(
      "Choose a Solana wallet that can sign messages.",
    );
  const { accounts } = await feature.connect();
  const usable = supportedAccounts(accounts);
  if (!usable.length)
    throw new PilotWalletError(
      "This wallet did not share a mainnet account that can sign messages.",
    );
  return usable;
}

export function watchPilotAccounts(
  wallet: PilotWallet,
  onChange: (accounts: readonly PilotAccount[]) => void,
) {
  const feature = methodOnFeature(wallet, "standard:events", "on") as {
    on(
      event: "change",
      listener: (event: { accounts?: readonly PilotAccount[] }) => void,
    ): () => void;
  } | null;
  return feature?.on("change", (event) => {
    if (event.accounts) onChange(supportedAccounts(event.accounts));
  });
}

function issuedAt(value: string) {
  if (typeof value !== "string") return NaN;
  const stamp = Date.parse(value);
  return Number.isFinite(stamp) && new Date(stamp).toISOString() === value
    ? stamp
    : NaN;
}

export function verifiedChallengeMessage(
  challenge: PilotChallenge,
  wallet: string,
  origin: string,
) {
  const fields = challenge.signInInput;
  if (
    !fields ||
    typeof challenge.challengeId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
      challenge.challengeId,
    ) ||
    challenge.challengeId.length !== 36
  )
    throw new PilotWalletError(
      "The pilot returned an invalid sign-in challenge.",
    );
  const {
    domain,
    address,
    statement,
    uri,
    version,
    chainId,
    nonce,
    issuedAt: start,
    expirationTime,
  } = fields;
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
    nonce.length !== 32 ||
    !/^[0-9a-f]{32}$/.test(nonce) ||
    !(duration > 0 && duration <= 5 * 60 * 1000) ||
    challenge.message !== expected
  ) {
    throw new PilotWalletError(
      "The pilot returned a sign-in challenge that does not match this site or wallet.",
    );
  }
  return new TextEncoder().encode(expected);
}

export async function signPilotChallenge(
  wallet: PilotWallet,
  account: PilotAccount,
  challenge: PilotChallenge,
  origin: string,
) {
  const feature = methodOnFeature(
    wallet,
    SIGN_MESSAGE,
    "signMessage",
  ) as SignMessageFeature | null;
  if (!feature || !supportedAccounts([account]).length)
    throw new PilotWalletError("This Solana account cannot sign messages.");
  const message = verifiedChallengeMessage(challenge, account.address, origin);
  const expected = message.slice();
  const [result] = await feature.signMessage({ account, message });
  if (
    !result ||
    (result.signatureType && result.signatureType !== "ed25519") ||
    result.signature.length !== 64 ||
    result.signedMessage.length !== expected.length ||
    !expected.every((byte, index) => byte === result.signedMessage[index])
  ) {
    throw new PilotWalletError(
      "The wallet signed a different message. Try signing in again.",
    );
  }
  return bs58.encode(result.signature);
}

export function readUnsignedPilotTransaction(base64: string, payer: string) {
  const account = bs58.decodeUnsafe(payer);
  let bytes: Uint8Array;
  try {
    if (base64.length > 1644) throw new Error();
    const raw = atob(base64);
    if (btoa(raw) !== base64) throw new Error();
    bytes = Uint8Array.from(raw, (byte) => byte.charCodeAt(0));
  } catch {
    throw new PilotWalletError("The pilot returned an invalid transaction.");
  }
  // The backend builds v0 transactions with one unsigned signature and the creator as payer.
  const messageStart = 65;
  const keyCount = bytes[messageStart + 4];
  const payerOffset = messageStart + 5;
  if (
    account?.length !== 32 ||
    bytes.length > 1232 ||
    bytes[0] !== 1 ||
    bytes.slice(1, messageStart).some((byte) => byte !== 0) ||
    bytes[messageStart] !== 0x80 ||
    bytes[messageStart + 1] !== 1 ||
    bytes[messageStart + 2] !== 0 ||
    !keyCount ||
    bytes.length < payerOffset + keyCount * 32 + 34 ||
    !account.every((byte, index) => byte === bytes[payerOffset + index])
  ) {
    throw new PilotWalletError(
      "The transaction does not match the project's creator wallet.",
    );
  }
  return bytes;
}

export async function sendPilotTransaction(
  wallet: PilotWallet,
  account: PilotAccount,
  payer: string,
  unsignedTransactionBase64: string,
) {
  const feature = signAndSendFeature(wallet);
  if (
    !feature ||
    account.address !== payer ||
    !account.features.includes(SIGN_AND_SEND) ||
    !supportedAccounts([account]).length
  ) {
    throw new PilotWalletError(
      "Choose the project's creator account in a wallet that can send Solana v0 transactions.",
    );
  }
  const [submitted] = await feature.signAndSendTransaction({
    account,
    chain: MAINNET,
    transaction: readUnsignedPilotTransaction(unsignedTransactionBase64, payer),
    options: {
      commitment: "confirmed",
      preflightCommitment: "confirmed",
      skipPreflight: false,
    },
  });
  if (submitted?.signature.length !== 64)
    throw new Error("The wallet did not return a valid transaction signature");
  return bs58.encode(submitted.signature);
}
