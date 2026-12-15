export interface PilotSession {
  wallet: string;
  expiresAt: string;
}

export interface PilotChallenge {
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

export interface PilotProject {
  mint: string;
  ownerWallet: string;
  quoteMint: string;
  quoteTokenProgram: string;
  quoteDecimals: number;
  observedSlot: number;
  status: "pending" | "approved" | "rejected";
  createdAt: string;
  updatedAt: string;
  reviewedAt: string | null;
}

export interface PilotDraft {
  version: number;
  graph: unknown;
  compiledHash: string;
}

export interface Preview {
  version: number;
  quoteMint: string;
  totalBaseUnits: string;
  recipients: Array<{
    address: string;
    basisPoints: number;
    amountBaseUnits: string;
  }>;
}

export interface ActivePilotWorkflow {
  draftVersion: number;
  verifiedSlot: number;
  activatedAt: string;
}

export interface PilotActivationStatus {
  revenueWallet: string | null;
  activation: ActivePilotWorkflow | null;
}

export type PilotSetupStep = "create" | "lock";

export interface PilotPreparedSetup {
  unsignedTransactionBase64: string;
  lastValidBlockHeight: number;
  step: PilotSetupStep;
  irreversible: boolean;
  quote: { mint: string; tokenProgram: string; decimals: number };
  projectWallet: string | null;
}

const errors: Record<string, string> = {
  activation_conflict:
    "A different draft version is already active. Refresh the project to see it.",
  auth_rate_limit: "Too many sign-in requests. Try again in a minute.",
  canonical_pool_missing: "This mint has no verified canonical PumpSwap pool.",
  creator_authority_unavailable:
    "This mint has no supported creator authority.",
  creator_mismatch:
    "Sign in with the wallet that controls this mint’s creator fees.",
  confirm_revenue_wallet:
    "Enter the exact project revenue wallet to prepare the redirect.",
  draft_not_found: "Save the fee split before previewing it.",
  draft_schema_changed:
    "This draft needs to be saved again before it can be previewed.",
  fee_route_unverified:
    "The permanent fee route is still unverified. Check the transaction in your wallet and try again after it finalizes.",
  fee_setup_unavailable:
    "This setup step is unavailable. Check whether the project already has a Pump.fun sharing configuration and whether the creator wallet has enough SOL for fees.",
  invalid_address: "Enter a valid Solana address.",
  invalid_wallet: "Choose a valid Solana wallet.",
  invalid_wallet_proof:
    "The wallet signature could not be verified. Try signing in again.",
  invalid_workflow:
    "The API rejected this split or preview amount. Check the recipient addresses and quote asset precision.",
  mint_taken: "This mint already has an application from another wallet.",
  origin_not_allowed: "This website is unavailable for pilot sign-in.",
  project_not_approved:
    "This project needs approval before you can save a draft.",
  project_not_found: "This project is unavailable for your wallet.",
  project_state_changed:
    "The project's on-chain fee settings changed. Refresh the project and check its current Pump.fun setup.",
  revenue_wallet_missing:
    "An operator needs to verify and register the project revenue wallet.",
  rpc_unavailable: "Solana data is temporarily unavailable. Try again shortly.",
  session_required: "Your session ended. Sign in again to continue.",
  sharing_locked: "This mint’s Pump.fun fee-sharing setup is already locked.",
  strategy_activation_unavailable:
    "This mint uses the dedicated feeOS strategy. Ask the operator to activate it.",
  unsupported_config:
    "This mint uses an unsupported fee-sharing configuration.",
  unsupported_fee_mode: "This mint’s Pump.fun fee mode is outside the pilot.",
  unverified_mint: "This mint could not be verified as a Pump.fun project.",
  version_conflict:
    "This draft changed since you opened it. Reload the latest version before saving or previewing.",
};

export class PilotApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(
      Object.hasOwn(errors, code)
        ? errors[code]
        : "The pilot API could not complete this request. Try again shortly.",
    );
    this.name = "PilotApiError";
    this.status = status;
    this.code = code;
  }
}

export function pilotErrorMessage(error: unknown) {
  return error instanceof PilotApiError
    ? error.message
    : "Unable to reach the pilot API. Try again shortly.";
}

export function createPilotApi(origin: string) {
  async function request<T>(
    path: string,
    method: "GET" | "POST" | "PUT" | "DELETE",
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
        : {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }),
      signal,
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data || typeof data !== "object") {
      const code = data?.error ?? data?.status;
      throw new PilotApiError(
        response.status,
        typeof code === "string" ? code : "invalid_response",
      );
    }
    return data as T;
  }
  const projectPath = (mint: string) =>
    `/v1/projects/${encodeURIComponent(mint)}`;
  const activationPath = (mint: string) => `${projectPath(mint)}/activation`;
  return {
    session: (signal?: AbortSignal) =>
      request<PilotSession>("/v1/auth/session", "GET", undefined, signal),
    challenge: (wallet: string) =>
      request<PilotChallenge>("/v1/auth/challenges", "POST", { wallet }),
    signIn: (challengeId: string, wallet: string, signature: string) =>
      request<PilotSession>("/v1/auth/sessions", "POST", {
        challengeId,
        wallet,
        signature,
      }),
    signOut: () =>
      request<{ signedOut: boolean }>("/v1/auth/session", "DELETE"),
    projects: (signal?: AbortSignal) =>
      request<{ projects: PilotProject[] }>(
        "/v1/projects",
        "GET",
        undefined,
        signal,
      ),
    apply: (mint: string) =>
      request<{ project: PilotProject }>("/v1/projects", "POST", { mint }),
    project: (mint: string, signal?: AbortSignal) =>
      request<{ project: PilotProject; draft: PilotDraft | null }>(
        projectPath(mint),
        "GET",
        undefined,
        signal,
      ),
    saveDraft: (mint: string, expectedVersion: number, graph: object) =>
      request<{ status: "saved"; draft: PilotDraft }>(
        `${projectPath(mint)}/draft`,
        "PUT",
        { expectedVersion, graph },
      ),
    preview: (mint: string, version: number, amount: string) =>
      request<Preview>(`${projectPath(mint)}/draft/preview`, "POST", {
        version,
        amount,
      }),
    activation: (mint: string, signal?: AbortSignal) =>
      request<PilotActivationStatus>(
        activationPath(mint),
        "GET",
        undefined,
        signal,
      ),
    prepareActivation: (
      mint: string,
      input: {
        version: number;
        step: PilotSetupStep;
        confirmedWallet?: string;
      },
    ) =>
      request<PilotPreparedSetup>(
        `${activationPath(mint)}/prepare`,
        "POST",
        input,
      ),
    confirmActivation: (mint: string, version: number) =>
      request<{ activation: ActivePilotWorkflow }>(
        `${activationPath(mint)}/confirm`,
        "POST",
        { version },
      ),
  };
}

export type PilotApi = ReturnType<typeof createPilotApi>;
