import { PublicKey, SystemProgram, type Connection } from "@solana/web3.js";
import { ApiError, needAddress } from "../api/http.ts";
import type { PostgresActivationStore } from "../db/activation.ts";
import type { PostgresProjectStore, Project } from "../db/projects.ts";
import { planPumpFeeSetup } from "../pump/fees.ts";
import { inspectPumpProject, requireProjectWallet } from "../pump/project.ts";
import { verifyEd25519Signature } from "../solana/signatures.ts";
import {
  compileWorkflow,
  WorkflowValidationError,
} from "../workflows/index.ts";

type Projects = Pick<
  PostgresProjectStore,
  "getOwnedProject" | "getProjectForReview" | "getDraft"
>;
type Activations = Pick<
  PostgresActivationStore,
  "registerWallet" | "getWallet" | "getActivation" | "activate"
>;

export function walletRecoveryMessage(
  mint: string,
  owner: string,
  wallet: string,
) {
  return [
    "feeOS project wallet registration",
    "Chain: solana:mainnet",
    `Project mint: ${mint}`,
    `Project creator: ${owner}`,
    `Recovery wallet: ${wallet}`,
  ].join("\n");
}

function sameQuote(
  project: Project,
  quote: { mint: string; tokenProgram: string; decimals: number },
) {
  return (
    project.quoteMint === quote.mint &&
    project.quoteTokenProgram === quote.tokenProgram &&
    project.quoteDecimals === quote.decimals
  );
}

export function createActivationService(
  projects: Projects,
  store: Activations,
  connection: Connection,
  strategyMint?: string,
) {
  async function checkRevenueWallet(wallet: PublicKey, minContextSlot: number) {
    const snapshot = await connection
      .getAccountInfoAndContext(wallet, {
        commitment: "finalized",
        minContextSlot,
      })
      .catch(() => {
        throw new ApiError(502, "rpc_unavailable");
      });
    if (
      !Number.isSafeInteger(snapshot.context.slot) ||
      snapshot.context.slot < minContextSlot
    )
      throw new ApiError(502, "rpc_unavailable");
    const account = snapshot.value;
    if (
      account &&
      (account.executable ||
        !account.owner.equals(SystemProgram.programId) ||
        account.data.length)
    )
      throw new ApiError(422, "invalid_revenue_wallet");
  }

  async function approved(mint: string, owner: string) {
    const project = await projects.getOwnedProject(mint, owner);
    if (!project) throw new ApiError(404, "project_not_found");
    if (project.status !== "approved")
      throw new ApiError(403, "project_not_approved");
    return project;
  }

  async function setupContext(
    mint: string,
    owner: string,
    expectedVersion: number,
  ) {
    const project = await approved(mint, owner);
    if (mint === strategyMint)
      throw new ApiError(409, "strategy_activation_unavailable");
    const wallet = await store.getWallet(mint, owner);
    if (!wallet) throw new ApiError(409, "revenue_wallet_missing");
    const draft = await projects.getDraft(mint, owner);
    if (!draft) throw new ApiError(404, "draft_not_found");
    if (draft.version !== expectedVersion)
      throw new ApiError(409, "version_conflict");
    try {
      const plan = compileWorkflow(draft.graph, {
        projectMint: project.mint,
        quoteMint: project.quoteMint,
        quoteTokenProgram: project.quoteTokenProgram,
        quoteDecimals: project.quoteDecimals,
        projectWallet: wallet.revenueWallet,
      });
      if (plan.planHash !== draft.compiledHash)
        throw new ApiError(409, "draft_schema_changed");
      return { project, plan, wallet: needAddress(wallet.revenueWallet) };
    } catch (error) {
      if (error instanceof WorkflowValidationError)
        throw new ApiError(422, "invalid_workflow");
      throw error;
    }
  }

  return {
    async status(mint: string, owner: string) {
      await approved(mint, owner);
      const [wallet, activation] = await Promise.all([
        store.getWallet(mint, owner),
        store.getActivation(mint, owner),
      ]);
      return {
        revenueWallet: wallet?.revenueWallet ?? null,
        activation: activation && {
          draftVersion: activation.draftVersion,
          verifiedSlot: activation.verifiedSlot,
          activatedAt: activation.activatedAt,
        },
      };
    },
    async register(mint: string, wallet: PublicKey, proof: string) {
      const project = await projects.getProjectForReview(mint);
      if (!project) throw new ApiError(404, "project_not_found");
      if (project.status !== "approved")
        throw new ApiError(403, "project_not_approved");
      const address = wallet.toBase58();
      if (
        [
          mint,
          project.ownerWallet,
          project.quoteMint,
          PublicKey.default.toBase58(),
        ].includes(address) ||
        !verifyEd25519Signature(
          wallet,
          proof,
          Buffer.from(
            walletRecoveryMessage(mint, project.ownerWallet, address),
          ),
        )
      )
        throw new ApiError(422, "invalid_revenue_wallet_proof");
      const current = await store.getWallet(mint, project.ownerWallet);
      if (current?.revenueWallet === address) return { revenueWallet: address };
      await checkRevenueWallet(wallet, project.observedSlot);
      const result = await store.registerWallet(
        mint,
        project.ownerWallet,
        address,
        proof,
      );
      if (result === "conflict")
        throw new ApiError(409, "revenue_wallet_conflict");
      return { revenueWallet: address };
    },
    async prepare(
      mint: string,
      owner: string,
      expectedVersion: number,
      step: "create" | "lock",
      confirmedWallet: string | null,
    ) {
      const { project, wallet } = await setupContext(
        mint,
        owner,
        expectedVersion,
      );
      if (step === "lock" && confirmedWallet !== wallet.toBase58())
        throw new ApiError(409, "confirm_revenue_wallet");
      if (step === "lock")
        await checkRevenueWallet(wallet, project.observedSlot);
      let prepared;
      try {
        prepared = await planPumpFeeSetup(
          connection,
          needAddress(mint),
          needAddress(owner),
          wallet,
          step,
          project.observedSlot,
        );
      } catch {
        throw new ApiError(422, "fee_setup_unavailable");
      }
      if (!sameQuote(project, prepared.quote))
        throw new ApiError(409, "project_state_changed");
      return prepared;
    },
    async confirm(mint: string, owner: string, expectedVersion: number) {
      await approved(mint, owner);
      const current = await store.getActivation(mint, owner);
      if (current) {
        if (current.draftVersion !== expectedVersion)
          throw new ApiError(409, "activation_conflict");
        return current;
      }
      const { project, wallet, plan } = await setupContext(
        mint,
        owner,
        expectedVersion,
      );
      const chain = await inspectPumpProject(
        connection,
        needAddress(mint),
        project.observedSlot,
      ).catch(() => {
        throw new ApiError(502, "rpc_unavailable");
      });
      if (
        chain.phase === "migrating" ||
        !sameQuote(project, {
          mint: chain.quote.mint.toBase58(),
          tokenProgram: chain.quote.tokenProgram.toBase58(),
          decimals: chain.quote.decimals,
        })
      )
        throw new ApiError(409, "project_state_changed");
      try {
        requireProjectWallet(chain, wallet);
      } catch {
        throw new ApiError(409, "fee_route_unverified");
      }
      await checkRevenueWallet(wallet, chain.stateSlot);
      const updated = await store.activate({
        mint,
        ownerWallet: owner,
        revenueWallet: wallet.toBase58(),
        draftVersion: expectedVersion,
        compiledHash: plan.planHash,
        verifiedSlot: chain.stateSlot,
      });
      const recorded = updated ?? (await store.getActivation(mint, owner));
      if (
        !recorded ||
        recorded.draftVersion !== expectedVersion ||
        recorded.compiledHash !== plan.planHash
      )
        throw new ApiError(409, "activation_conflict");
      return recorded;
    },
  };
}

export type ActivationService = ReturnType<typeof createActivationService>;
