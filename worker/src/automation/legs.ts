import { bondingCurvePda } from "@pump-fun/pump-sdk";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
  getMint,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import {
  type Connection,
  PublicKey,
  SystemProgram,
  type TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import { describeCoin } from "../router/coin.ts";
import { allocateHolderRewards, planHolderRewards } from "../router/holder-rewards.ts";
import { jupiterSwapToUsdc, USDC_MINT } from "../router/jupiter.ts";
import { type Leg, LegError, MIN_LEG_LAMPORTS } from "../router/legs.ts";
import {
  BUYBACK_UNITS,
  buybackInstructions,
  LIQUIDITY_UNITS,
  liquidityInstructions,
  mintInfo,
  PlanError,
} from "../router/plan.ts";

// Destinations the worker executes with its own transaction, funded from a per-leg bucket
// in the deployment's carry. Wallet legs are paid directly by the payout transaction.
export type ActionLeg = Exclude<Leg, { type: "wallet" }>;

// Carry key of a leg. Wallet keys are their address, so carries written before action legs existed
// stay valid. Action keys cannot collide with addresses (base58 never contains "_" or ":").
export function legKey(leg: Leg) {
  if (leg.type === "wallet") return leg.address;
  if (leg.type === "usdc") return `usdc:${leg.address}`;
  return leg.type;
}

export function actionLegFor(legs: readonly Leg[], key: string): ActionLeg | null {
  const leg = legs.find((item) => item.type !== "wallet" && legKey(item) === key);
  return leg && leg.type !== "wallet" ? leg : null;
}

// One-time account rent a leg transaction may pay from the gas reserve (token accounts,
// Pump volume accumulators). Leftovers stay in the wallet and are swept back into the split.
export const LEG_RENT_BUFFER_LAMPORTS = 8_000_000n;
// Legs whose transaction could not be built (pool moved, route unavailable) wait this long.
export const LEG_RETRY_MS = 10 * 60 * 1000;

const PAY_CREATOR_UNITS = 30_000;
const USDC_UNITS = 1_000_000;
const HOLDER_UNITS = 80_000;

// A leg that cannot run right now. Its bucket stays owed and is retried later; other legs,
// payouts and claims continue meanwhile.
export class LegUnavailable extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "LegUnavailable";
    this.code = code;
  }
}

const backoff = new Map<string, number>();

export function deferLeg(mint: string, key: string, now = Date.now()) {
  backoff.set(`${mint}:${key}`, now + LEG_RETRY_MS);
}

export function clearLegBackoff() {
  backoff.clear();
}

// The first action leg whose bucket has reached its minimum and is not waiting on a retry.
export function readyActionLeg(
  input: { mint: string; legs: readonly Leg[]; legCarry: Record<string, string>; maximumPayoutLamports: string },
  now = Date.now(),
) {
  for (const leg of input.legs) {
    if (leg.type === "wallet") continue;
    const key = legKey(leg);
    const bucket = BigInt(input.legCarry[key] ?? "0");
    if (bucket < MIN_LEG_LAMPORTS[leg.type]) continue;
    if ((backoff.get(`${input.mint}:${key}`) ?? 0) > now) continue;
    // Large buckets are spent in slices so no single swap moves more than one payout's worth.
    const maximum = BigInt(input.maximumPayoutLamports);
    return { key, lamports: (bucket < maximum ? bucket : maximum).toString() };
  }
  return null;
}

function fits(payer: PublicKey, instructions: TransactionInstruction[]) {
  try {
    const message = new TransactionMessage({
      payerKey: payer,
      recentBlockhash: PublicKey.default.toBase58(),
      instructions,
    }).compileToV0Message();
    return new VersionedTransaction(message).serialize().length <= 1232;
  } catch {
    return false;
  }
}

// Coin tokens sitting in the project wallet (leftovers from a liquidity deposit, or anything sent
// to it) belong to the creator, as they would after a manual run. Returned before the leg runs.
async function returnStrayTokens(
  connection: Connection,
  mint: PublicKey,
  wallet: PublicKey,
  owner: PublicKey,
) {
  const { tokenProgram, decimals } = await mintInfo(connection, mint);
  const source = getAssociatedTokenAddressSync(mint, wallet, false, tokenProgram);
  // A missing account means there is nothing to return.
  const info = await connection.getTokenAccountBalance(source, "finalized").catch(() => null);
  const amount = info ? BigInt(info.value.amount) : 0n;
  if (amount <= 0n) return [];
  const destination = getAssociatedTokenAddressSync(mint, owner, false, tokenProgram);
  return [
    createAssociatedTokenAccountIdempotentInstruction(wallet, destination, owner, mint, tokenProgram),
    createTransferCheckedInstruction(source, mint, destination, wallet, amount, decimals, [], tokenProgram),
  ];
}

export interface LegBuild {
  instructions: TransactionInstruction[];
  units: number;
  description: string;
}

// Builds the instructions for one action leg, signed by the project wallet. Throws LegUnavailable
// when the leg cannot run right now.
export async function buildActionLeg(
  connection: Connection,
  input: { mint: string; owner: string; projectWallet: string; leg: ActionLeg; lamports: bigint; minContextSlot: number },
): Promise<LegBuild> {
  const mint = new PublicKey(input.mint);
  const wallet = new PublicKey(input.projectWallet);
  const owner = new PublicKey(input.owner);
  const { leg, lamports } = input;
  try {
    if (leg.type === "usdc") {
      const recipient = new PublicKey(leg.address);
      const destination = getAssociatedTokenAddressSync(USDC_MINT, recipient, false, TOKEN_PROGRAM_ID);
      const swap = await jupiterSwapToUsdc({ user: wallet, lamports, destination, slippageBps: 100, compact: true });
      const instructions = [
        createAssociatedTokenAccountIdempotentInstruction(wallet, destination, recipient, USDC_MINT, TOKEN_PROGRAM_ID),
        ...swap.instructions,
      ];
      if (!fits(wallet, instructions))
        throw new LegUnavailable("swap_too_large", "No compact USDC route is available right now");
      return { instructions, units: USDC_UNITS, description: `swap to USDC for ${leg.label}` };
    }

    const { summary: coin, project } = await describeCoin(connection, mint);

    if (leg.type === "holder_rewards") {
      const plan = await planHolderRewards(
        connection, mint, project.base.tokenProgram,
        [wallet, owner, bondingCurvePda(mint), project.pool],
        lamports, project.slot,
      );
      for (let count = plan.ranked.length; count > 0; count--) {
        const payouts = allocateHolderRewards(plan.ranked.slice(0, count), lamports, plan.minimum);
        if (!payouts.length) break;
        const instructions = payouts.map(({ wallet: to, lamports: amount }) =>
          SystemProgram.transfer({ fromPubkey: wallet, toPubkey: new PublicKey(to), lamports: amount }));
        if (fits(wallet, instructions))
          return { instructions, units: HOLDER_UNITS, description: `reward ${payouts.length} holders` };
      }
      throw new LegUnavailable("no_eligible_holders", "No holder would receive the minimum reward yet");
    }

    const strays = await returnStrayTokens(connection, mint, wallet, owner);

    if (leg.type === "buyback_burn") {
      const { instructions } = await buybackInstructions(connection, coin, wallet, lamports);
      return { instructions: [...strays, ...instructions], units: BUYBACK_UNITS, description: "buy back and burn" };
    }

    // Liquidity needs the PumpSwap pool. Before graduation the share goes to the creator,
    // exactly as a manual run keeps it in the creator wallet.
    if (!coin.graduated || !coin.pool)
      return {
        instructions: [SystemProgram.transfer({ fromPubkey: wallet, toPubkey: owner, lamports })],
        units: PAY_CREATOR_UNITS,
        description: "pay the liquidity share to the creator until the coin graduates",
      };
    const built = await liquidityInstructions(connection, coin, wallet, lamports);
    // LP tokens go to the creator, as they do after a manual run.
    const lpAccount = await connection.getAccountInfo(built.lpMint, "confirmed");
    if (!lpAccount) throw new LegUnavailable("pool_unavailable", "The pool's LP mint was not found");
    const lpProgram = lpAccount.owner;
    const { decimals } = await getMint(connection, built.lpMint, "confirmed", lpProgram);
    const from = getAssociatedTokenAddressSync(built.lpMint, wallet, false, lpProgram);
    const to = getAssociatedTokenAddressSync(built.lpMint, owner, false, lpProgram);
    return {
      instructions: [
        ...strays,
        ...built.instructions,
        createAssociatedTokenAccountIdempotentInstruction(wallet, to, owner, built.lpMint, lpProgram),
        createTransferCheckedInstruction(from, built.lpMint, to, wallet, built.lpTokens, decimals, [], lpProgram),
      ],
      units: LIQUIDITY_UNITS,
      description: "add liquidity and send the LP tokens to the creator",
    };
  } catch (error) {
    if (error instanceof LegUnavailable) throw error;
    if (error instanceof PlanError || error instanceof LegError) throw new LegUnavailable(error.code, error.message);
    // Network, RPC and quote failures are transient for a leg.
    throw new LegUnavailable("leg_build_failed", error instanceof Error ? error.name : "unknown");
  }
}
