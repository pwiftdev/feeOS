import bs58 from "bs58";

export const MAX_SPLIT_RECIPIENTS = 5;
export const TOTAL_BASIS_POINTS = 10_000;

export interface SplitRow {
  address: string;
  share: string;
}

export function validSolanaAddress(address: string) {
  return (
    /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address) &&
    bs58.decodeUnsafe(address)?.length === 32
  );
}

export function splitBasisPoints(share: string) {
  const match = /^(0|[1-9][0-9]{0,2})(?:\.([0-9]{1,2}))?$/.exec(share.trim());
  if (!match) return null;
  const points = Number(match[1]) * 100 + Number(match[2]?.padEnd(2, "0") ?? 0);
  return points <= TOTAL_BASIS_POINTS ? points : null;
}

export function basisPointsPercent(points: number) {
  const whole = Math.floor(points / 100);
  const fraction = String(points % 100)
    .padStart(2, "0")
    .replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : String(whole);
}

export class SplitInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SplitInputError";
  }
}

export function buildSplitGraph(
  rows: readonly SplitRow[],
  projectMint: string,
  quoteMint: string,
) {
  if (!rows.length || rows.length > MAX_SPLIT_RECIPIENTS)
    throw new SplitInputError("Add one to five recipient wallets.");
  const seen = new Set([
    projectMint,
    quoteMint,
    "11111111111111111111111111111111",
  ]);
  const recipients = rows.map(({ address, share }, index) => {
    const wallet = address.trim();
    const basisPoints = splitBasisPoints(share);
    if (!validSolanaAddress(wallet))
      throw new SplitInputError(
        `Enter a valid Solana address for recipient ${index + 1}.`,
      );
    if (seen.has(wallet))
      throw new SplitInputError(
        `Recipient ${index + 1} repeats an address or uses a mint address.`,
      );
    if (!basisPoints)
      throw new SplitInputError(
        `Enter a positive percentage with up to two decimals for recipient ${index + 1}.`,
      );
    seen.add(wallet);
    return {
      address: wallet,
      basisPoints,
      outputId: `output-${index + 1}`,
      walletId: `wallet-${index + 1}`,
    };
  });
  if (
    recipients.reduce((total, { basisPoints }) => total + basisPoints, 0) !==
    TOTAL_BASIS_POINTS
  ) {
    throw new SplitInputError("Recipient percentages must add up to 100%.");
  }
  return {
    nodes: [
      {
        id: "pump",
        data: {
          moduleType: "creator_fees",
          enabled: true,
          sourcePlatform: "Pump.fun",
        },
      },
      { id: "vault", data: { moduleType: "vault", enabled: true } },
      {
        id: "split",
        data: {
          moduleType: "split",
          enabled: true,
          outputs: recipients.map(({ outputId, basisPoints }) => ({
            id: outputId,
            basisPoints,
          })),
        },
      },
      ...recipients.map(({ walletId, address }) => ({
        id: walletId,
        data: { moduleType: "wallet", enabled: true, address },
      })),
    ],
    edges: [
      { id: "e1", source: "pump", target: "vault" },
      { id: "e2", source: "vault", target: "split" },
      ...recipients.map(({ walletId, outputId }, index) => ({
        id: `e${index + 3}`,
        source: "split",
        sourceHandle: outputId,
        target: walletId,
      })),
    ],
  };
}

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function readSplitGraph(graph: unknown): SplitRow[] | null {
  const value = object(graph);
  if (!Array.isArray(value?.nodes) || !Array.isArray(value.edges)) return null;
  const split = value.nodes
    .map(object)
    .find((node) => object(node?.data)?.moduleType === "split");
  const outputs = object(split?.data)?.outputs;
  if (
    !split ||
    !Array.isArray(outputs) ||
    !outputs.length ||
    outputs.length > MAX_SPLIT_RECIPIENTS
  )
    return null;
  const rows: SplitRow[] = [];
  for (const raw of outputs) {
    const output = object(raw);
    if (typeof output?.id !== "string") return null;
    const points =
      output.basisPoints ??
      (typeof output.pct === "number" || typeof output.pct === "string"
        ? splitBasisPoints(String(output.pct))
        : null);
    if (
      typeof points !== "number" ||
      !Number.isInteger(points) ||
      points <= 0 ||
      points > TOTAL_BASIS_POINTS
    )
      return null;
    const edge = value.edges
      .map(object)
      .find(
        (candidate) =>
          candidate?.source === split.id &&
          candidate?.sourceHandle === output.id,
      );
    const target =
      edge && value.nodes.map(object).find((node) => node?.id === edge.target);
    const wallet = object(target?.data);
    if (
      wallet?.moduleType !== "wallet" ||
      typeof wallet.address !== "string" ||
      !validSolanaAddress(wallet.address)
    )
      return null;
    rows.push({ address: wallet.address, share: basisPointsPercent(points) });
  }
  return rows;
}

export function formatBaseUnits(units: string, decimals: number) {
  if (!decimals) return units;
  const digits = units.padStart(decimals + 1, "0");
  const fraction = digits.slice(-decimals).replace(/0+$/, "");
  return `${digits.slice(0, -decimals)}${fraction ? `.${fraction}` : ""}`;
}
