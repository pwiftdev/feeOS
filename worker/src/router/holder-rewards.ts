import { AccountLayout, AccountState } from "@solana/spl-token";
import {
  type Connection,
  type GetProgramAccountsResponse,
  PublicKey,
  SystemProgram,
} from "@solana/web3.js";
import { LegError } from "./legs.ts";

export const MAX_REWARD_HOLDERS = 12;
const MAX_SNAPSHOT_ACCOUNTS = 10_000;
const INCINERATOR = new PublicKey(
  "1nc1nerator11111111111111111111111111111111",
);

export function holderBalances(
  accounts: GetProgramAccountsResponse,
  mint: PublicKey,
  tokenProgram: PublicKey,
  excluded: readonly PublicKey[],
) {
  if (accounts.length > MAX_SNAPSHOT_ACCOUNTS)
    throw new LegError(
      "holder_snapshot_too_large",
      "The token account snapshot exceeds the supported size",
    );
  const ignored = new Set(
    [...excluded, INCINERATOR, PublicKey.default].map((key) => key.toBase58()),
  );
  const seen = new Set<string>();
  const holders = new Map<string, bigint>();
  for (const { pubkey, account } of accounts) {
    const key = pubkey.toBase58();
    if (
      seen.has(key) ||
      !account.owner.equals(tokenProgram) ||
      account.data.length !== AccountLayout.span
    )
      throw new LegError(
        "invalid_holder_snapshot",
        "Token account snapshot is invalid",
      );
    seen.add(key);
    const {
      mint: accountMint,
      owner,
      amount,
      state,
    } = AccountLayout.decode(account.data);
    if (
      !accountMint.equals(mint) ||
      (state !== AccountState.Initialized && state !== AccountState.Frozen)
    )
      throw new LegError(
        "invalid_holder_snapshot",
        "Token account snapshot is invalid",
      );
    const address = owner.toBase58();
    if (
      amount === 0n ||
      ignored.has(address) ||
      !PublicKey.isOnCurve(owner.toBytes())
    )
      continue;
    holders.set(address, (holders.get(address) ?? 0n) + amount);
  }
  return holders;
}

// Ranks holders by balance, largest first; ties break on address so the order is deterministic.
export function rankHolders(holders: ReadonlyMap<string, bigint>) {
  return [...holders].sort(([a, x], [b, y]) => (x === y ? (a < b ? -1 : 1) : x > y ? -1 : 1));
}

// Splits the budget across the given holders in proportion to balance. Holders whose share
// would fall below the minimum are dropped (smallest first) and their share goes to the rest,
// and rounding dust is handed out by largest remainder, so every lamport of the budget goes
// to holders.
export function allocateHolderRewards(
  holders: ReadonlyMap<string, bigint> | readonly (readonly [string, bigint])[],
  budget: bigint,
  minimum: bigint,
) {
  let ranked = holders instanceof Map ? rankHolders(holders) : [...(holders as [string, bigint][])];
  ranked = ranked.filter(([, balance]) => balance > 0n);
  while (ranked.length) {
    const total = ranked.reduce((sum, [, balance]) => sum + balance, 0n);
    const smallest = ranked[ranked.length - 1][1];
    if ((budget * smallest) / total >= minimum) {
      const shares = ranked.map(([wallet, balance]) => ({
        wallet,
        lamports: (budget * balance) / total,
        rest: (budget * balance) % total,
      }));
      let dust = budget - shares.reduce((sum, { lamports }) => sum + lamports, 0n);
      for (const share of [...shares].sort((a, b) => (a.rest === b.rest ? 0 : a.rest > b.rest ? -1 : 1))) {
        if (dust <= 0n) break;
        share.lamports += 1n;
        dust -= 1n;
      }
      return shares
        .map(({ wallet, lamports }) => ({ wallet, lamports }))
        .sort((a, b) => (a.wallet < b.wallet ? -1 : 1));
    }
    ranked = ranked.slice(0, -1);
  }
  return [];
}

export async function planHolderRewards(
  connection: Connection,
  mint: PublicKey,
  tokenProgram: PublicKey,
  excluded: readonly PublicKey[],
  budget: bigint,
  minContextSlot: number,
) {
  const snapshot = await connection.getProgramAccounts(tokenProgram, {
    commitment: "finalized",
    minContextSlot,
    withContext: true,
    filters: [{ memcmp: { offset: 0, bytes: mint.toBase58() } }],
    dataSlice: { offset: 0, length: AccountLayout.span },
  });
  const slot = snapshot.context.slot;
  if (!Number.isSafeInteger(slot) || slot < minContextSlot)
    throw new LegError(
      "invalid_holder_snapshot",
      "The token account snapshot is stale",
    );

  const holders = holderBalances(snapshot.value, mint, tokenProgram, excluded);
  // Only the largest holders are paid, so look at a few extra in case some are not plain wallets.
  const candidates = new Map(rankHolders(holders).slice(0, MAX_REWARD_HOLDERS * 2));
  holders.clear();
  for (const [wallet, balance] of candidates) holders.set(wallet, balance);

  const walletKeys = [...holders.keys()].map((wallet) => new PublicKey(wallet));
  if (walletKeys.length) {
    const { context, value } =
      await connection.getMultipleAccountsInfoAndContext(walletKeys, {
        commitment: "finalized",
        minContextSlot: slot,
      });
    if (context.slot < slot || value.length !== walletKeys.length)
      throw new LegError(
        "invalid_holder_snapshot",
        "Holder wallet accounts could not be verified",
      );
    value.forEach((account, index) => {
      if (
        account &&
        (account.executable ||
          !account.owner.equals(SystemProgram.programId) ||
          account.data.length)
      )
        holders.delete(walletKeys[index].toBase58());
    });
  }
  const rent = await connection.getMinimumBalanceForRentExemption(
    0,
    "finalized",
  );
  if (!Number.isSafeInteger(rent) || rent < 0)
    throw new LegError(
      "invalid_holder_snapshot",
      "The minimum SOL payout could not be verified",
    );
  const minimum = BigInt(Math.max(rent, 1_000_000));
  const top = rankHolders(holders).slice(0, MAX_REWARD_HOLDERS);
  const payouts = allocateHolderRewards(top, budget, minimum);
  if (!payouts.length)
    throw new LegError(
      "no_holder_rewards",
      "There are no eligible holder payouts above the minimum",
    );
  return { slot, payouts, ranked: top, minimum };
}
