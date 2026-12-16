import { NATIVE_MINT } from "@solana/spl-token";
import { PublicKey, SystemProgram, VersionedTransaction, type Connection } from "@solana/web3.js";
import bs58 from "bs58";
import type { Pool } from "pg";
import { ApiError, needAddress } from "../api/http.ts";
import { planPumpFeeSetup } from "../pump/fees.ts";
import { inspectPumpProject, requireProjectWallet } from "../pump/project.ts";
import { feeSetupState } from "../pump/setup-state.ts";
import { retryStaleRpc } from "../solana/retry.ts";
import { sameAfterWalletAdjustments } from "../solana/wallet-adjustments.ts";
import { verifyEd25519Signature } from "../solana/signatures.ts";
import { automationPolicy, FUNDING_LAMPORTS } from "./policy.ts";
import { automationStore, type Deployment } from "./store.ts";
import type { AutomationWallets } from "./wallet.ts";

type SetupStep = "create" | "lock";

function view(row: Deployment) {
  return {
    mint: row.mint,
    projectWallet: row.projectWallet,
    flowVersion: row.flowVersion,
    legs: row.legs,
    minimumClaimLamports: row.minimumClaimLamports,
    maximumPayoutLamports: row.maximumPayoutLamports,
    gasTargetLamports: row.gasTargetLamports,
    feeReserveLamports: row.feeReserveLamports,
    state: row.state,
    paused: row.paused,
    creditLamports: row.creditLamports,
    carriedLamports: Object.values(row.legCarry).reduce((sum, value) => sum + BigInt(value), 0n).toString(),
    gasLamports: row.gasLamports,
    lowGas: row.lowGas,
    consecutiveFailures: row.consecutiveFailures,
    lastPayoutAt: row.lastPayoutAt,
    verifiedSlot: row.verifiedSlot,
    activatedAt: row.activatedAt,
    cancelledAt: row.cancelledAt,
    refundedAt: row.refundedAt,
    note: row.note,
  };
}

export function automationEnrollment(pool: Pool, connection: Connection, wallets: AutomationWallets) {
  const store = automationStore(pool);

  async function requireReady() {
    if (!(await store.ready(wallets.fingerprint)))
      throw new ApiError(503, "automation_worker_unavailable");
  }

  async function get(owner: string, mint: string) {
    const row = await store.get(owner, mint);
    if (!row) throw new ApiError(404, "automation_not_found");
    return row;
  }

  const chainState = (row: Deployment) => retryStaleRpc(() => readChainState(row));

  async function readChainState(row: Deployment) {
    const wallet = needAddress(row.projectWallet);
    const chain = await inspectPumpProject(connection, needAddress(row.mint));
    if (!chain.quote.mint.equals(NATIVE_MINT))
      throw new ApiError(422, "non_sol_quote");
    const account = await connection.getAccountInfoAndContext(wallet, {
      commitment: "finalized",
      minContextSlot: chain.stateSlot,
    });
    if (account.value && (account.value.executable || account.value.data.length ||
      !account.value.owner.equals(SystemProgram.programId)))
      throw new ApiError(422, "invalid_revenue_wallet");
    const balance = account.value?.lamports ?? 0;
    let redirected = false;
    try {
      requireProjectWallet(chain, wallet);
      redirected = true;
    } catch {
      // The setup instructions are offered only while the creator can still edit the shares.
    }
    const setup = feeSetupState(chain);
    const nextStep = setup.status === "setup_available" && setup.authority.equals(new PublicKey(row.owner))
      ? setup.nextStep : null;
    return { wallet, chain, balance, redirected, nextStep };
  }

  async function setup(owner: string, mint: string, step: SetupStep) {
    await requireReady();
    const row = await get(owner, mint);
    if (row.state !== "setup") throw new ApiError(409, "automation_locked");
    const state = await chainState(row);
    if (state.balance < FUNDING_LAMPORTS) throw new ApiError(409, "automation_needs_funding");
    if (state.nextStep !== step) throw new ApiError(409, "automation_setup_changed");
    return { row, state };
  }

  return {
    async list(owner: string) {
      return (await store.list(owner)).map(view);
    },
    async status(owner: string, mint: string) {
      const row = await store.get(owner, mint);
      const ready = await store.ready(wallets.fingerprint);
      if (!row || row.state !== "setup") return { deployment: row && view(row), ready, setup: null };
      const state = await chainState(row);
      return {
        deployment: view(row),
        ready,
        setup: {
          balanceLamports: state.balance.toString(),
          fundingLamports: FUNDING_LAMPORTS.toString(),
          redirected: state.redirected,
          nextStep: state.nextStep,
        },
      };
    },
    async provision(owner: string, mint: string, input: { trialRun?: unknown; thresholdLamports?: unknown }) {
      await requireReady();
      let existing = await store.get(owner, mint);
      // A cancelled and refunded enrollment is archived so the creator can start again.
      if (existing?.state === "cancelled" && existing.refundedAt &&
        await store.archiveRefunded(mint, `owner:${owner}`))
        existing = null;
      if (existing) return view(existing);
      if (typeof input.trialRun !== "string" ||
        !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(input.trialRun))
        throw new ApiError(400, "automation_trial_required");

      const { rows } = await pool.query<{ version: number; legs: unknown; steps: { signature?: string }[] }>(
        `SELECT f.version, f.legs, r.steps FROM feeos_flows f
         JOIN feeos_runs r ON r.wallet = f.wallet AND r.flow_version = f.version AND r.mint = f.mint
         WHERE f.wallet = $1 AND f.mint = $2 AND r.id = $3 AND r.status = 'completed' AND r.trial_simulated`,
        [owner, mint, input.trialRun],
      );
      const trial = rows[0];
      if (!trial || !trial.steps.length) throw new ApiError(409, "automation_trial_required");
      const policy = automationPolicy(owner, trial.legs, input.thresholdLamports);
      const signatures = trial.steps.flatMap(({ signature }) => signature ? [signature] : []);
      if (signatures.length !== trial.steps.length)
        throw new ApiError(409, "automation_trial_required");
      const { value: statuses } = await connection.getSignatureStatuses(
        signatures,
        { searchTransactionHistory: true },
      );
      if (statuses.length !== signatures.length || statuses.some((status) => status?.confirmationStatus !== "finalized" || status.err !== null))
        throw new ApiError(409, "automation_trial_required");

      const chain = await inspectPumpProject(connection, needAddress(mint));
      const state = feeSetupState(chain);
      if (!chain.quote.mint.equals(NATIVE_MINT) || state.status !== "setup_available" ||
        !state.authority.equals(needAddress(owner)))
        throw new ApiError(422, "automation_setup_changed");

      const projectWallet = wallets.generate(mint);
      const row = await store.register({
        ...policy,
        mint,
        owner,
        trialRun: input.trialRun,
        flowVersion: trial.version,
        projectWallet: projectWallet.address,
        encryptedKey: projectWallet.encryptedKey,
        keyVersion: wallets.keyVersion,
        // Pump receipts from this slot on are credited, including ones before activation.
        scanFloorSlot: chain.stateSlot,
      });
      if (!row) throw new ApiError(409, "automation_setup_changed");
      return view(row);
    },
    async prepare(owner: string, mint: string, step: SetupStep, confirmedWallet: unknown) {
      const { row, state } = await setup(owner, mint, step);
      if (step === "lock" && confirmedWallet !== row.projectWallet)
        throw new ApiError(400, "confirm_revenue_wallet");
      const plan = await retryStaleRpc(() =>
        planPumpFeeSetup(connection, needAddress(mint), needAddress(owner), state.wallet, step, state.chain.stateSlot));
      const tx = VersionedTransaction.deserialize(Buffer.from(plan.unsignedTransactionBase64, "base64"));
      if (!(await store.saveSetupMessage(mint, step, Buffer.from(tx.message.serialize()).toString("base64"), plan.lastValidBlockHeight)))
        throw new ApiError(409, "automation_setup_changed");
      return plan;
    },
    async submit(owner: string, mint: string, step: SetupStep, wire: unknown) {
      await setup(owner, mint, step);
      if (typeof wire !== "string" || wire.length > 1_644)
        throw new ApiError(400, "invalid_transaction");
      let tx: VersionedTransaction;
      try {
        tx = VersionedTransaction.deserialize(Buffer.from(wire, "base64"));
      } catch {
        throw new ApiError(400, "invalid_transaction");
      }
      const message = tx.message.serialize();
      const { rows } = await pool.query<{ message: string; last_valid_block_height: string }>(
        "SELECT message, last_valid_block_height FROM feeos_automation_setup_messages WHERE mint = $1 AND step = $2",
        [mint, step],
      );
      if (!rows[0] || !sameAfterWalletAdjustments(Buffer.from(rows[0].message, "base64"), message) ||
        tx.signatures.length !== 1 || !tx.message.staticAccountKeys[0].equals(needAddress(owner)))
        throw new ApiError(400, "transaction_mismatch");
      const signature = bs58.encode(tx.signatures[0]);
      if (!verifyEd25519Signature(needAddress(owner), signature, message))
        throw new ApiError(400, "transaction_unsigned");
      if (await connection.getBlockHeight("confirmed") > Number(rows[0].last_valid_block_height))
        throw new ApiError(409, "automation_setup_expired");
      // The transaction affects only Pump's setup states. Either signer cannot undo a finalized lock.
      const sent = await connection.sendRawTransaction(tx.serialize(), {
        skipPreflight: false, maxRetries: 0, preflightCommitment: "confirmed",
      }).catch(() => null);
      return { signature, acknowledged: sent === signature };
    },
    // Cancel is allowed only before the permanent redirect: the fee route must not point at the
    // project wallet and any prepared lock message must have expired. The worker then returns the
    // project wallet balance to the owner.
    async cancel(owner: string, mint: string) {
      const row = await get(owner, mint);
      if (row.state === "cancelled") return view(row);
      if (row.state !== "setup") throw new ApiError(409, "automation_locked");
      const state = await chainState(row);
      if (state.redirected) throw new ApiError(409, "automation_redirected");
      const height = await connection.getBlockHeight("finalized");
      const { cancelled, lockPending } = await store.cancel(owner, mint, state.chain.stateSlot, height);
      if (lockPending) throw new ApiError(409, "automation_lock_pending");
      if (!cancelled) throw new ApiError(409, "automation_setup_changed");
      return view(cancelled);
    },
    async activate(owner: string, mint: string, confirmedWallet: unknown) {
      const row = await get(owner, mint);
      if (row.state !== "setup") return view(row);
      await requireReady();
      if (confirmedWallet !== row.projectWallet) throw new ApiError(400, "confirm_revenue_wallet");
      const state = await chainState(row);
      if (!state.redirected) throw new ApiError(409, "fee_route_unverified");
      if (state.balance < FUNDING_LAMPORTS) throw new ApiError(409, "automation_needs_funding");
      const active = await store.activate(owner, mint, state.chain.stateSlot);
      if (!active) throw new ApiError(409, "automation_setup_changed");
      return view(active);
    },
  };
}

export type AutomationEnrollment = ReturnType<typeof automationEnrollment>;
