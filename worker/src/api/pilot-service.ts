import type { PublicKey } from "@solana/web3.js";
import type { PostgresProjectStore, Project } from "../db/projects.ts";
import {
  allocateWorkflow,
  compileWorkflow,
  parseQuoteAmount,
  WorkflowValidationError,
} from "../workflows/index.ts";
import { ApiError, needAddress } from "./http.ts";
import type { InspectProject } from "./rpc-inspection.ts";

type Store = Pick<
  PostgresProjectStore,
  | "submitApplication"
  | "listOwnedProjects"
  | "getOwnedProject"
  | "getProjectForReview"
  | "listPendingProjects"
  | "reviewProject"
  | "getDraft"
  | "saveDraft"
>;

function compile(project: Project, graph: unknown) {
  return compileWorkflow(graph, {
    projectMint: project.mint,
    quoteMint: project.quoteMint,
    quoteTokenProgram: project.quoteTokenProgram,
    quoteDecimals: project.quoteDecimals,
  });
}

function workflowResult<T>(run: () => T) {
  try {
    return run();
  } catch (error) {
    if (error instanceof WorkflowValidationError)
      throw new ApiError(422, "invalid_workflow");
    throw error;
  }
}

export function createPilotService(store: Store, inspect: InspectProject) {
  async function owned(mint: string, ownerWallet: string) {
    const project = await store.getOwnedProject(mint, ownerWallet);
    if (!project) throw new ApiError(404, "project_not_found");
    return project;
  }

  async function eligible(mint: PublicKey, ownerWallet: string) {
    const creator = needAddress(ownerWallet);
    const inspected = await inspect(mint, creator);
    if (inspected.setup.status !== "setup_available")
      throw new ApiError(422, inspected.setup.status);
    return inspected;
  }

  async function detail(mint: string, ownerWallet: string) {
    const project = await owned(mint, ownerWallet);
    return { project, draft: await store.getDraft(mint, ownerWallet) };
  }

  return {
    list: (ownerWallet: string) => store.listOwnedProjects(ownerWallet),
    pending: () => store.listPendingProjects(),
    detail,
    async apply(mint: PublicKey, ownerWallet: string) {
      const address = mint.toBase58();
      const existing = await store.getOwnedProject(address, ownerWallet);
      if (existing) return { status: "existing", project: existing } as const;
      const chain = await eligible(mint, ownerWallet);
      const applied = await store.submitApplication({
        mint: address,
        ownerWallet,
        quoteMint: chain.quoteMint,
        quoteTokenProgram: chain.quoteTokenProgram,
        quoteDecimals: chain.quoteDecimals,
        observedSlot: chain.slot,
      });
      if (applied.status === "mint_taken")
        throw new ApiError(409, "mint_taken");
      return applied;
    },
    async review(mint: PublicKey, decision: "approved" | "rejected") {
      const address = mint.toBase58();
      const project = await store.getProjectForReview(address);
      if (!project) throw new ApiError(404, "project_not_found");
      if (project.status === decision) return project;
      if (project.status !== "pending")
        throw new ApiError(409, "review_conflict");
      let observedSlot: number | undefined;
      if (decision === "approved") {
        const chain = await eligible(mint, project.ownerWallet);
        if (
          chain.slot < project.observedSlot ||
          chain.quoteMint !== project.quoteMint ||
          chain.quoteTokenProgram !== project.quoteTokenProgram ||
          chain.quoteDecimals !== project.quoteDecimals
        ) {
          throw new ApiError(409, "project_state_changed");
        }
        observedSlot = chain.slot;
      }
      const updated = await store.reviewProject({
        mint: address,
        decision,
        observedSlot,
      });
      if (updated) return updated;
      const current = await store.getProjectForReview(address);
      if (current?.status === decision) return current;
      throw new ApiError(409, "review_conflict");
    },
    async saveDraft(
      mint: string,
      ownerWallet: string,
      expectedVersion: number,
      graph: unknown,
    ) {
      const project = await owned(mint, ownerWallet);
      if (project.status !== "approved")
        throw new ApiError(403, "project_not_approved");
      const plan = workflowResult(() => compile(project, graph));
      const result = await store.saveDraft({
        mint,
        ownerWallet,
        expectedVersion,
        graph: graph as object,
        compiledPlan: plan,
        compiledHash: plan.planHash,
      });
      if (result.status === "not_found")
        throw new ApiError(404, "project_not_found");
      if (result.status === "project_not_approved")
        throw new ApiError(403, "project_not_approved");
      return result;
    },
    async preview(
      mint: string,
      ownerWallet: string,
      expectedVersion: number,
      amount: unknown,
    ) {
      const { project, draft } = await detail(mint, ownerWallet);
      if (!draft) throw new ApiError(404, "draft_not_found");
      if (draft.version !== expectedVersion)
        throw new ApiError(409, "version_conflict");
      const plan = workflowResult(() => compile(project, draft.graph));
      if (plan.planHash !== draft.compiledHash)
        throw new ApiError(409, "draft_schema_changed");
      return workflowResult(() => {
        const total = parseQuoteAmount(amount, plan.quoteDecimals);
        return {
          version: draft.version,
          quoteMint: plan.quoteMint,
          totalBaseUnits: total.toString(),
          recipients: allocateWorkflow(plan, total),
        };
      });
    },
  };
}
