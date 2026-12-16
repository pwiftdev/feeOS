import type { Airdrop, AirdropInput, AirdropQuote } from "./airdrop";

export interface Session {
  wallet: string;
  expiresAt: string;
}

export interface Challenge {
  challengeId: string;
  message: string;
  signInInput: {
    domain: string;
    address: string;
    statement: string;
    uri: string;
    version: string;
    chainId: string;
    nonce: string;
    issuedAt: string;
    expirationTime: string;
  };
}

export type LegType = "wallet" | "usdc" | "buyback_burn" | "liquidity" | "holder_rewards";
export type Leg =
  | { type: "wallet"; label: string; address: string; bps: number }
  | { type: "usdc"; label: string; address: string; bps: number }
  | { type: "buyback_burn"; bps: number }
  | { type: "liquidity"; bps: number }
  | { type: "holder_rewards"; bps: number };

export interface Coin {
  mint: string;
  name: string;
  symbol: string;
  creator: string;
  mode: "direct" | "fee_sharing";
  phase: "bonding" | "migrating" | "pumpswap";
  graduated: boolean;
  pool: string | null;
  quoteMint: string;
  solQuote: boolean;
  decimals: number;
  shareholders: { address: string; bps: number }[];
}

export interface CoinInfo {
  coin: Coin;
  claimableLamports: string | null;
  blocker: "not_creator" | "fee_sharing_coin" | "non_sol_quote" | null;
}

export interface Flow {
  mint: string;
  name: string;
  symbol: string;
  legs: Leg[];
  version: number;
  updatedAt: string;
}

export type StepKind = "claim" | "buyback" | "liquidity" | "usdc";
export type StepStatus = "pending" | "sent" | "confirmed" | "failed" | "expired";
export interface RunStep {
  kind: StepKind;
  description: string;
  details: Record<string, string>;
  status: StepStatus;
  signature: string | null;
  error: string | null;
  transaction?: string;
}
export interface Allocation {
  type: LegType | "keep";
  label?: string;
  address?: string;
  bps: number;
  lamports: string;
  skipped: boolean;
  reason?: string;
}
export type RunStatus = "prepared" | "running" | "completed" | "partial" | "failed" | "expired";
export interface Run {
  id: string;
  wallet: string;
  mint: string;
  flowVersion: number;
  claimLamports: string;
  allocations: Allocation[];
  steps: RunStep[];
  status: RunStatus;
  createdAt: string;
  updatedAt: string;
}

export interface Automation {
  mint: string;
  projectWallet: string;
  flowVersion: number;
  legs: Extract<Leg, { type: "wallet" }>[];
  minimumClaimLamports: string;
  maximumPayoutLamports: string;
  gasTargetLamports: string;
  feeReserveLamports: string;
  state: "setup" | "active" | "blocked" | "cancelled";
  paused: boolean;
  creditLamports: string;
  carriedLamports: string;
  gasLamports: string | null;
  lowGas: boolean;
  consecutiveFailures: number;
  lastPayoutAt: string | null;
  cancelledAt: string | null;
  refundedAt: string | null;
  note: string | null;
}

type SetupStep = "create" | "lock";

interface AutomationStatus {
  deployment: Automation | null;
  ready: boolean;
  setup: {
    balanceLamports: string;
    fundingLamports: string;
    redirected: boolean;
    nextStep: SetupStep | null;
  } | null;
}

export interface ExplorerFlow {
  mint: string;
  name: string;
  symbol: string;
  creator: string;
  legs: Leg[];
  runs: number;
  routedLamports: string;
  lastRunAt: string | null;
  updatedAt: string;
}

const errors: Record<string, string> = {
  airdrop_batch_pending: "This airdrop changed or a batch is still being sent. Refresh its status.",
  airdrop_blockhash_expired: "The signed batches expired before they were sent. Sign a fresh set.",
  airdrop_cost_changed: "The estimated SOL cost increased. Review a new estimate before continuing.",
  airdrop_in_progress: "Finish or stop your current airdrop first.",
  airdrop_not_found: "That airdrop was not found.",
  airdrop_simulation_failed: "Solana rejected this batch in simulation. Check that you still have enough tokens and SOL before trying again.",
  insufficient_airdrop_sol: "Your wallet needs more SOL to cover the estimated fees and token-account rent while staying rent-exempt.",
  insufficient_airdrop_tokens: "Your wallet's associated token account needs more spendable tokens.",
  invalid_airdrop_amount: "Enter a positive amount per wallet that fits the token's precision and supply limits.",
  invalid_airdrop_cost: "The cost estimate is missing. Estimate the airdrop again.",
  invalid_airdrop_count: "Enter between 1 and 500 recipient wallets.",
  invalid_airdrop_mint: "Enter a valid SPL token mint.",
  invalid_airdrop_recipient: "Each recipient must be a Solana wallet other than your own.",
  invalid_airdrop_token_account: "A recipient's token account is frozen or cannot receive this token.",
  unsupported_airdrop_mint: "This token has extensions that the airdrop does not support.",
  automation_locked: "This coin has a permanent automation. Its split is locked and the flow can no longer be edited.",
  automation_in_setup: "This coin is being set up for permanent automation. Cancel the setup before editing the flow.",
  automation_redirected: "Pump already redirects this coin's fees to the project wallet. Finish deploying instead of cancelling.",
  automation_lock_pending: "A prepared permanent redirect could still land. Wait about two minutes, then cancel again.",
  automation_not_found: "No automation exists for this coin.",
  automation_needs_funding: "Wait for at least 0.05 SOL to finalize in the project wallet.",
  automation_setup_changed: "The on-chain setup has changed. Check the latest status.",
  automation_setup_expired: "The unsigned setup expired. Check status and prepare it again.",
  automation_trial_required: "Simulate and complete a real run of the current saved version. Wait for it to finalize.",
  automation_unavailable: "Permanent deployment is currently unavailable.",
  automation_wallet_splits_only: "Permanent deployment requires 100% split between one to five SOL wallet destinations.",
  automation_worker_unavailable: "The automation worker is offline. Wait before funding or redirecting fees.",
  fee_route_unverified: "Pump has yet to finalize the fee redirect to this project wallet.",
  invalid_automation_threshold: "The claim threshold must be between 0.002 and 1 SOL, with at least 0.001 SOL per destination.",
  trial_simulation_failed: "Solana rejected the claim simulation. Check the wallet balance and destinations.",
  auth_rate_limit: "Too many sign-in attempts. Wait a minute and try again.",
  busy: "feeOS is busy. Try again in a few seconds.",
  holder_snapshot_too_large: "This coin has too many token accounts to snapshot.",
  invalid_holder_snapshot: "The holder snapshot could not be verified. Try again.",
  no_holder_rewards: "No eligible holder would receive the 0.001 SOL minimum. Increase the reward share or wait for more fees.",
  buy_over_budget: "The pool price moved while preparing. Try again.",
  buy_too_small: "A buyback or liquidity share is too small for this pool.",
  claim_not_confirmed: "The claim step did not confirm, so there is nothing to retry. Start a new run.",
  coin_already_routed: "Another wallet already routes this coin.",
  curve_complete: "This coin is migrating to PumpSwap. Try again in a few minutes.",
  duplicate_recipient: "Each destination can appear only once.",
  expired_challenge: "The sign-in request expired. Try again.",
  fee_sharing_coin:
    "This coin uses Pump.fun fee sharing, so Pump already splits its fees. feeOS routes coins whose creator wallet receives the fees directly.",
  flow_not_found: "Save a flow first.",
  invalid_address: "Enter a valid Solana address.",
  invalid_label: "Name each destination (up to 40 characters).",
  invalid_legs: "Add 1 to 8 destinations.",
  invalid_recipient: "Enter a valid recipient wallet. Your own wallet already keeps the unassigned share.",
  invalid_share: "Shares must be at least 0.01% each and add up to 100% or less.",
  invalid_transaction: "The signed transaction could not be read.",
  invalid_wallet: "This wallet address is not supported.",
  invalid_wallet_proof: "The wallet signature could not be verified. Try signing in again.",
  non_sol_quote: "This coin trades against a token other than SOL. feeOS routes SOL creator fees for now.",
  not_creator: "Connect the wallet that created this coin on Pump.fun.",
  not_graduated: "Liquidity needs the coin's PumpSwap pool, which exists after graduation.",
  nothing_to_claim: "Not enough creator fees yet. You need at least 0.002 SOL waiting to run the flow.",
  origin_not_allowed: "This site is not allowed to use the feeOS API.",
  previous_step_unconfirmed: "Wait for the previous step to confirm.",
  rpc_unavailable: "Solana data is temporarily unavailable. Try again shortly.",
  run_in_progress: "A run is still in progress. Let it finish first.",
  run_not_found: "That run was not found.",
  session_required: "Sign in with your wallet to continue.",
  step_not_pending: "This step was already sent.",
  swap_unavailable: "The USDC swap route is unavailable right now. Try again shortly.",
  transaction_mismatch: "The signed transaction differs from the one prepared. Nothing was sent.",
  transaction_too_large: "Too many wallet destinations for one transaction. Remove one and try again.",
  transaction_unsigned: "The wallet returned an unsigned transaction.",
  unsupported_fee_mode: "This coin uses a Pump.fun fee mode feeOS cannot route (cashback, holder rewards or mayhem).",
  unverified_mint: "This address is not a Pump.fun coin.",
};

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string) {
    super(errors[code] ?? "feeOS could not complete this request. Try again shortly.");
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

export function errorMessage(error: unknown) {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.name === "WalletError") return error.message;
  // Wallets often throw plain objects such as { code: 4001, message: "User rejected the request." }.
  const raw = error as { message?: unknown; code?: unknown } | null;
  const detail =
    typeof error === "string" ? error : raw && typeof raw === "object" && typeof raw.message === "string" ? raw.message : "";
  if (raw?.code === 4001 || /reject|denied|cancel|declined/i.test(detail)) return "You cancelled the request in your wallet.";
  if (error instanceof TypeError && /fetch|network|load failed/i.test(detail))
    return "Could not reach feeOS. Check your connection and try again.";
  if (detail) return detail.length > 160 ? `${detail.slice(0, 157)}…` : detail;
  return "Something went wrong. Please try again.";
}

/** An airdrop error that names the recipient it refers to (server codes look like `code:index`). */
export class AirdropRecipientError extends ApiError {
  readonly index: number;
  readonly address: string | undefined;
  constructor(status: number, code: string, index: number, address?: string) {
    super(status, code);
    this.index = index;
    this.address = address;
    this.message = `${this.message} Wallet #${index + 1}${address ? `: ${address}` : ""}.`;
  }
}

async function airdropRecipient<T>(input: AirdropInput, pending: Promise<T>) {
  try {
    return await pending;
  } catch (error) {
    const match = error instanceof ApiError ? /^([a-z_]+):(\d+)$/.exec(error.code) : null;
    if (!match || !(error instanceof ApiError)) throw error;
    const index = Number(match[2]);
    throw new AirdropRecipientError(error.status, match[1], index, input.recipients[index]);
  }
}

export function createApi(origin: string) {
  async function request<T>(
    path: string,
    method: "GET" | "POST" | "PUT" | "DELETE" = "GET",
    body?: object,
    signal?: AbortSignal,
  ): Promise<T> {
    const response = await fetch(`${origin}${path}`, {
      method,
      credentials: "include",
      cache: "no-store",
      redirect: "error",
      ...(body === undefined
        ? {}
        : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
      signal,
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data || typeof data !== "object") {
      const code = data?.error;
      throw new ApiError(response.status, typeof code === "string" ? code : "invalid_response");
    }
    return data as T;
  }
  return {
    session: (signal?: AbortSignal) => request<Session>("/v1/auth/session", "GET", undefined, signal),
    challenge: (wallet: string) => request<Challenge>("/v1/auth/challenges", "POST", { wallet }),
    signIn: (challengeId: string, wallet: string, signature: string) =>
      request<Session>("/v1/auth/sessions", "POST", { challengeId, wallet, signature }),
    signOut: () => request<{ signedOut: boolean }>("/v1/auth/session", "DELETE"),
    latestAirdrop: (signal?: AbortSignal) =>
      request<{ airdrop: Airdrop | null }>("/v1/airdrops", "GET", undefined, signal),
    quoteAirdrop: (input: AirdropInput) =>
      airdropRecipient(input, request<AirdropQuote>("/v1/airdrops/quote", "POST", input)),
    createAirdrop: (input: AirdropInput, maxLamports: number) =>
      airdropRecipient(input, request<Airdrop>("/v1/airdrops", "POST", { ...input, maxLamports })),
    /** Prepares up to ten unsent batches from `from` onward, for one wallet prompt. */
    prepareAirdropBatches: (id: string, from = 0) =>
      request<{ transactions: { index: number; transaction: string }[] }>(
        `/v1/airdrops/${id}/batches/${from}/prepare`,
        "POST",
        {},
      ),
    submitAirdropBatch: (id: string, index: number, transaction: string) =>
      request<Airdrop>(`/v1/airdrops/${id}/batches/${index}/submit`, "POST", { transaction }),
    rebroadcastAirdrop: (id: string) =>
      request<Airdrop>(`/v1/airdrops/${id}/rebroadcast`, "POST", {}),
    stopAirdrop: (id: string) =>
      request<Airdrop>(`/v1/airdrops/${id}/stop`, "POST", {}),
    coin: (mint: string, signal?: AbortSignal) =>
      request<CoinInfo>(`/v1/coins/${encodeURIComponent(mint)}`, "GET", undefined, signal),
    flow: (signal?: AbortSignal) =>
      request<{ flow: Flow | null; claimableLamports: string | null }>("/v1/flow", "GET", undefined, signal),
    saveFlow: (mint: string, legs: Leg[]) => request<{ flow: Flow }>("/v1/flow", "PUT", { mint, legs }),
    runs: (signal?: AbortSignal) => request<{ runs: Run[] }>("/v1/runs", "GET", undefined, signal),
    prepareRun: () => request<{ run: Run }>("/v1/runs", "POST", {}),
    run: (id: string, signal?: AbortSignal) => request<{ run: Run }>(`/v1/runs/${id}`, "GET", undefined, signal),
    submitStep: (id: string, index: number, transaction: string) =>
      request<{ run: Run }>(`/v1/runs/${id}/steps/${index}`, "POST", { transaction }),
    retryRun: (id: string) => request<{ run: Run }>(`/v1/runs/${id}/retry`, "POST", {}),
    automations: (signal?: AbortSignal) =>
      request<{ deployments: Automation[] }>("/v1/automations", "GET", undefined, signal),
    automation: (mint: string, signal?: AbortSignal) =>
      request<AutomationStatus>(`/v1/automations/${encodeURIComponent(mint)}`, "GET", undefined, signal),
    provisionAutomation: (mint: string, trialRun: string, thresholdLamports: number) =>
      request<Automation>(`/v1/automations/${encodeURIComponent(mint)}/provision`, "POST", { trialRun, thresholdLamports }),
    prepareAutomation: (mint: string, step: SetupStep, confirmedWallet: string) =>
      request<{ unsignedTransactionBase64: string }>(`/v1/automations/${encodeURIComponent(mint)}/prepare`, "POST", { step, confirmedWallet }),
    submitAutomation: (mint: string, step: SetupStep, transaction: string) =>
      request<{ signature: string; acknowledged: boolean }>(`/v1/automations/${encodeURIComponent(mint)}/submit`, "POST", { step, transaction }),
    activateAutomation: (mint: string, confirmedWallet: string) =>
      request<Automation>(`/v1/automations/${encodeURIComponent(mint)}/activate`, "POST", { confirmedWallet }),
    cancelAutomation: (mint: string) =>
      request<Automation>(`/v1/automations/${encodeURIComponent(mint)}/cancel`, "POST", {}),
    explorer: (signal?: AbortSignal) => request<{ flows: ExplorerFlow[] }>("/v1/explorer", "GET", undefined, signal),
    explorerCoin: (mint: string, signal?: AbortSignal) =>
      request<{ flow: ExplorerFlow & { version: number }; runs: Run[] }>(
        `/v1/explorer/${encodeURIComponent(mint)}`,
        "GET",
        undefined,
        signal,
      ),
  };
}

export type Api = ReturnType<typeof createApi>;

export const LAMPORTS = 1_000_000_000;
export function sol(lamports: string | number | bigint | null | undefined, digits = 4) {
  if (lamports === null || lamports === undefined) return "—";
  const value = Number(lamports) / LAMPORTS;
  const tiny = value > 0 && value < 10 ** -digits;
  const max = tiny ? 9 : digits;
  return `${value.toLocaleString("en-US", { maximumFractionDigits: max, minimumFractionDigits: 0 })} SOL`;
}
export const solscanTx = (signature: string) => `https://solscan.io/tx/${signature}`;
export const solscanAccount = (address: string) => `https://solscan.io/account/${address}`;
export const pumpCoin = (mint: string) => `https://pump.fun/coin/${mint}`;
