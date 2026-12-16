import bs58 from "bs58";

export const MAX_RECIPIENTS = 500;
/** Batches the server prepares for one wallet prompt (matches the worker). */
export const BATCHES_PER_PROMPT = 10;

export interface AirdropInput {
  mint: string;
  amount: string;
  recipients: string[];
}

export interface AirdropBatchQuote {
  recipients: string[];
  transactionFee: number;
  priorityFee: number;
  computeUnits: number;
  accountRent: number;
  newAccounts: number;
}

export interface AirdropQuote {
  mint: string;
  amount: string;
  decimals: number;
  amountBaseUnits: string;
  totalBaseUnits: string;
  transactionFee: number;
  priorityFee: number;
  priorityMicroLamports: number;
  accountRent: number;
  reserveLamports: number;
  availableLamports: number;
  batches: AirdropBatchQuote[];
}

export type AirdropBatchState = "ready" | "pending" | "confirmed" | "finalized";

export interface Airdrop {
  id: string;
  quote: AirdropQuote;
  status: "active" | "completed" | "stopped";
  batches: {
    index: number;
    recipients: number;
    state: AirdropBatchState;
    signature: string | null;
  }[];
  receipts: {
    index: number;
    signature: string;
    status: "finalized" | "failed" | "dropped";
  }[];
}

export function tokenAmount(units: string, decimals: number) {
  if (!decimals) return units;
  const padded = units.padStart(decimals + 1, "0");
  const fraction = padded.slice(-decimals).replace(/0+$/, "");
  const whole = padded.slice(0, -decimals);
  return fraction ? `${whole}.${fraction}` : whole;
}

export function isAddress(value: string) {
  if (!BASE58.test(value)) return false;
  return bs58.decodeUnsafe(value)?.length === 32;
}

export interface ParsedRecipients {
  addresses: string[];
  duplicates: number;
  ownWallet: boolean;
  amountColumn: boolean;
  headers: number;
  invalid: { line: number; value: string }[];
}

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const HEADER = /^(?:address|addresses|wallet|wallets|owner|recipient|recipients|pubkey|public[ _-]?key|public|key|name|label|account|amount|amounts|tokens?|qty|quantity|value)$/i;

/**
 * Reads pasted recipients: one per line, comma/whitespace separated, or CSV rows such
 * as `address,amount` (only the first column counts). Header rows are skipped and
 * duplicates removed, keeping the first occurrence.
 */
export function parseRecipients(text: string, wallet?: string): ParsedRecipients {
  const seen = new Set<string>();
  const result: ParsedRecipients = {
    addresses: [],
    duplicates: 0,
    ownWallet: false,
    amountColumn: false,
    headers: 0,
    invalid: [],
  };
  text.split(/\r?\n/).forEach((raw, row) => {
    const cells = raw
      .split(/[,;\t ]+/)
      .map((cell) => cell.trim().replace(/^["']|["']$/g, ""))
      .filter(Boolean);
    if (!cells.length) return;
    if (cells.every((cell) => HEADER.test(cell))) {
      result.headers += 1;
      return;
    }
    // A CSV row: the first column is the wallet, anything after it is ignored. A second
    // cell that looks like an address is treated as another recipient instead.
    const csv =
      cells.length > 1 &&
      raw.includes(",") &&
      isAddress(cells[0]) &&
      !BASE58.test(cells[1]);
    const values = csv ? [cells[0]] : cells;
    if (csv) result.amountColumn = true;
    for (const value of values) {
      if (NUMBER.test(value)) {
        result.amountColumn = true;
        continue;
      }
      if (!isAddress(value)) {
        result.invalid.push({ line: row + 1, value });
        continue;
      }
      if (value === wallet) {
        result.ownWallet = true;
        continue;
      }
      if (seen.has(value)) {
        result.duplicates += 1;
        continue;
      }
      seen.add(value);
      result.addresses.push(value);
    }
  });
  return result;
}
