import {
  checkedAsset,
  checkedRecipients,
  isBasisPoints,
  makeCompiledPlan,
  matchesQuote,
  MAX_RECIPIENTS,
  WorkflowValidationError,
  type CompiledWorkflow,
  type SplitRecipient,
  type WorkflowContext,
} from "./plan.ts";

export {
  allocateWorkflow,
  parseQuoteAmount,
  WorkflowValidationError,
} from "./plan.ts";
export type { CompiledWorkflow, WorkflowContext } from "./plan.ts";

type NodeKind = "creator_fees" | "vault" | "split" | "wallet";
type RecordValue = Record<string, unknown>;

interface GraphNode {
  id: string;
  kind: NodeKind;
  data: RecordValue;
}

const dataFields: Record<NodeKind, readonly string[]> = {
  creator_fees: ["sourcePlatform"],
  vault: [],
  split: ["outputs"],
  wallet: ["recipientId", "address"],
};
const commonFields = ["moduleType", "label", "enabled", "token"];

function object(value: unknown): RecordValue {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new WorkflowValidationError("The workflow must use JSON objects");
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null)
    throw new WorkflowValidationError("The workflow must use JSON objects");
  return value as RecordValue;
}

function id(value: unknown) {
  if (
    typeof value !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value)
  )
    throw new WorkflowValidationError(
      "Workflow IDs must use letters, numbers, dashes or underscores",
    );
  return value;
}

function checkFields(data: RecordValue, allowed: readonly string[]) {
  if (Object.keys(data).some((key) => !allowed.includes(key)))
    throw new WorkflowValidationError(
      "The workflow contains unsupported action settings",
    );
  if (
    data.label !== undefined &&
    (typeof data.label !== "string" || data.label.length > 128)
  )
    throw new WorkflowValidationError(
      "Workflow labels must be text of at most 128 characters",
    );
}

function readNode(raw: unknown, quoteMint: string): GraphNode {
  const node = object(raw);
  const data = object(node.data);
  const kind = data.moduleType;
  if (typeof kind !== "string" || !Object.hasOwn(dataFields, kind))
    throw new WorkflowValidationError(
      "Only Pump creator fees, a vault, a split and wallets are supported",
    );
  const typedKind = kind as NodeKind;
  checkFields(data, [...commonFields, ...dataFields[typedKind]]);
  if (data.enabled !== true)
    throw new WorkflowValidationError("All workflow nodes must be enabled");
  if (
    node.type !== undefined &&
    node.type !== (typedKind === "vault" ? "vault" : "module")
  )
    throw new WorkflowValidationError(
      "The node type conflicts with its workflow module",
    );
  if (node.position !== undefined) {
    const { x, y } = object(node.position);
    if (
      typeof x !== "number" ||
      !Number.isFinite(x) ||
      typeof y !== "number" ||
      !Number.isFinite(y)
    )
      throw new WorkflowValidationError(
        "Graph positions must be finite numbers",
      );
  }
  if (!matchesQuote(data.token, quoteMint))
    throw new WorkflowValidationError(
      "A module asset does not match the project's quote mint",
    );
  if (
    typedKind === "creator_fees" &&
    data.sourcePlatform !== undefined &&
    data.sourcePlatform !== "Pump.fun"
  )
    throw new WorkflowValidationError("The fee source must be Pump.fun");
  return { id: id(node.id), kind: typedKind, data };
}

function percentageBasisPoints(value: unknown) {
  if (typeof value !== "number" && typeof value !== "string")
    throw new WorkflowValidationError(
      "A percentage must have up to two decimal places",
    );
  const match = /^(0|[1-9][0-9]{0,2})(?:\.([0-9]{1,2}))?$/.exec(String(value));
  if (!match)
    throw new WorkflowValidationError(
      "A percentage must have up to two decimal places",
    );
  return Number(match[1]) * 100 + Number(match[2]?.padEnd(2, "0") ?? 0);
}

function readOutputs(data: RecordValue, walletCount: number) {
  if (!Array.isArray(data.outputs) || data.outputs.length !== walletCount)
    throw new WorkflowValidationError(
      "Each split output must connect to one wallet",
    );
  const outputs = new Map<
    string,
    { basisPoints: number; recipientId: unknown }
  >();
  for (const raw of data.outputs) {
    const output = object(raw);
    checkFields(output, ["id", "label", "pct", "basisPoints", "recipientId"]);
    const handle = id(output.id);
    if (outputs.has(handle))
      throw new WorkflowValidationError("Split output handles must be unique");
    const percentage =
      output.pct === undefined ? undefined : percentageBasisPoints(output.pct);
    const basisPoints =
      output.basisPoints === undefined ? percentage : output.basisPoints;
    if (
      !isBasisPoints(basisPoints) ||
      (percentage !== undefined && percentage !== basisPoints)
    )
      throw new WorkflowValidationError(
        "Each split share must agree with its positive whole basis points",
      );
    outputs.set(handle, { basisPoints, recipientId: output.recipientId });
  }
  return outputs;
}

function recipientAddress(
  data: RecordValue,
  outputRecipient: unknown,
  context: WorkflowContext,
) {
  const addresses = new Set<string>();
  if (data.address !== undefined) {
    if (typeof data.address !== "string")
      throw new WorkflowValidationError("A wallet address must be text");
    addresses.add(data.address);
  }
  for (const ref of [data.recipientId, outputRecipient]) {
    if (ref === undefined) continue;
    const recipientId = id(ref);
    const address =
      context.recipients && Object.hasOwn(context.recipients, recipientId)
        ? context.recipients[recipientId]
        : undefined;
    if (typeof address !== "string")
      throw new WorkflowValidationError(
        "A referenced recipient is missing from this project",
      );
    addresses.add(address);
  }
  const [address] = addresses;
  if (addresses.size !== 1)
    throw new WorkflowValidationError(
      "Each wallet output must resolve to one consistent address",
    );
  return address;
}

export function compileWorkflow(
  input: unknown,
  context: WorkflowContext,
): CompiledWorkflow {
  const asset = checkedAsset(context);
  const graph = object(input);
  if (
    !Array.isArray(graph.nodes) ||
    graph.nodes.length < 4 ||
    graph.nodes.length > 3 + MAX_RECIPIENTS
  )
    throw new WorkflowValidationError(
      "A workflow needs a fee source, a vault, a split and one to five wallets",
    );
  if (
    !Array.isArray(graph.edges) ||
    graph.edges.length !== graph.nodes.length - 1
  )
    throw new WorkflowValidationError(
      "Connect the fee source, vault, split and all wallets",
    );

  const nodes = Array.from(graph.nodes, (node) =>
    readNode(node, asset.quoteMint),
  );
  const byId = new Map(nodes.map((node) => [node.id, node]));
  if (byId.size !== nodes.length)
    throw new WorkflowValidationError("Workflow node IDs must be unique");
  const sources = nodes.filter(({ kind }) => kind === "creator_fees");
  const vaults = nodes.filter(({ kind }) => kind === "vault");
  const splits = nodes.filter(({ kind }) => kind === "split");
  if (sources.length !== 1 || vaults.length !== 1 || splits.length !== 1)
    throw new WorkflowValidationError(
      "A workflow needs exactly one fee source, vault and split",
    );
  const [source] = sources;
  const [vault] = vaults;
  const [split] = splits;
  const outputs = readOutputs(split.data, nodes.length - 3);
  const edges = new Set<string>();
  const connected = new Set<string>();
  const recipients: SplitRecipient[] = [];
  for (const raw of graph.edges) {
    const edge = object(raw);
    const edgeId = id(edge.id);
    const target = byId.get(id(edge.target));
    const origin = id(edge.source);
    const handle = edge.sourceHandle == null ? null : id(edge.sourceHandle);
    if (
      edges.has(edgeId) ||
      !target ||
      connected.has(target.id) ||
      edge.targetHandle != null
    )
      throw new WorkflowValidationError(
        "Workflow edges must have unique IDs and one input per node",
      );
    edges.add(edgeId);
    connected.add(target.id);
    if (target.id === vault.id && origin === source.id && handle === null)
      continue;
    if (target.id === split.id && origin === vault.id && handle === null)
      continue;
    const output = handle && outputs.get(handle);
    if (origin !== split.id || target.kind !== "wallet" || !handle || !output)
      throw new WorkflowValidationError(
        "Only the fee source, vault, split and connected wallet paths are supported",
      );
    outputs.delete(handle);
    recipients.push({
      address: recipientAddress(target.data, output.recipientId, context),
      basisPoints: output.basisPoints,
    });
  }
  if (!connected.has(vault.id) || !connected.has(split.id) || outputs.size > 0)
    throw new WorkflowValidationError(
      "Every split output needs its own connected wallet",
    );
  return makeCompiledPlan(
    asset,
    checkedRecipients(recipients, asset, context.projectWallet),
  );
}
