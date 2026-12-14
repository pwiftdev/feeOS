import { creatorVaultPda } from "@pump-fun/pump-sdk";
import {
  getAssociatedTokenAddressSync,
  TOKEN_2022_PROGRAM_ID,
  TokenInstruction,
  TransferFeeInstruction,
} from "@solana/spl-token";
import type { PublicKey, VersionedTransactionResponse } from "@solana/web3.js";
import bs58 from "bs58";

// A transfer-fee mint can withhold part of a distribution from the receiving ATA.
// Prove the balance delta belongs to this distribution before crediting it.
export function readToken2022FeeCredit(
  receipt: VersionedTransactionResponse,
  quote: PublicKey,
  wallet: PublicKey,
  sharing: PublicKey,
  gross: bigint,
) {
  const {
    meta,
    transaction: { message },
  } = receipt;
  if (!meta || meta.err)
    throw new Error("Missing successful Token-2022 fee receipt");
  const associated = (owner: PublicKey) =>
    getAssociatedTokenAddressSync(quote, owner, true, TOKEN_2022_PROGRAM_ID);
  const destination = associated(wallet);
  const source = associated(creatorVaultPda(sharing));
  const keys = message.getAccountKeys({
    accountKeysFromLookups: meta.loadedAddresses,
  });
  const instructions = [
    ...message.compiledInstructions.map((ix) => ({
      program: keys.get(ix.programIdIndex),
      accounts: ix.accountKeyIndexes,
      data: Buffer.from(ix.data),
    })),
    ...(meta.innerInstructions ?? []).flatMap((group) =>
      group.instructions.map((ix) => ({
        program: keys.get(ix.programIdIndex),
        accounts: ix.accounts,
        data: Buffer.from(bs58.decode(ix.data)),
      })),
    ),
  ];
  let receivedGross = 0n;
  let initialized = false;
  for (const { program, accounts, data } of instructions) {
    if (
      !program?.equals(TOKEN_2022_PROGRAM_ID) ||
      !accounts.some((index) => keys.get(index)?.equals(destination))
    )
      continue;
    const kind = data[0];
    if (keys.get(accounts[0])?.equals(destination)) {
      if (kind === TokenInstruction.InitializeImmutableOwner) continue;
      if (
        kind === TokenInstruction.InitializeAccount ||
        kind === TokenInstruction.InitializeAccount2 ||
        kind === TokenInstruction.InitializeAccount3
      ) {
        initialized = true;
        continue;
      }
    }
    const hasFee =
      kind === TokenInstruction.TransferFeeExtension &&
      data[1] === TransferFeeInstruction.TransferCheckedWithFee &&
      data.length === 19;
    const checked =
      kind === TokenInstruction.TransferChecked && data.length === 10;
    const unchecked = kind === TokenInstruction.Transfer && data.length === 9;
    if (
      (!hasFee && !checked && !unchecked) ||
      !keys.get(accounts[0])?.equals(source) ||
      !keys.get(accounts[unchecked ? 1 : 2])?.equals(destination) ||
      (!unchecked && !keys.get(accounts[1])?.equals(quote))
    ) {
      throw new Error(
        "Token-2022 fee receipt includes unrelated changes to the revenue account",
      );
    }
    receivedGross += data.readBigUInt64LE(hasFee ? 2 : 1);
  }
  if (receivedGross !== gross)
    throw new Error("Token-2022 fee transfers do not match the Pump receipt");
  const before = meta.preTokenBalances?.find(({ accountIndex }) =>
    keys.get(accountIndex)?.equals(destination),
  );
  const after = meta.postTokenBalances?.find(({ accountIndex }) =>
    keys.get(accountIndex)?.equals(destination),
  );
  const matches = (balance: NonNullable<typeof after>) =>
    balance.mint === quote.toBase58() &&
    (!balance.owner || balance.owner === wallet.toBase58()) &&
    (!balance.programId ||
      balance.programId === TOKEN_2022_PROGRAM_ID.toBase58());
  if (!after || !matches(after) || (before ? !matches(before) : !initialized)) {
    throw new Error(
      "Token-2022 fee receipt is missing verified revenue account balances",
    );
  }
  const credit =
    BigInt(after.uiTokenAmount.amount) -
    BigInt(before?.uiTokenAmount.amount ?? 0);
  if (credit < 0n || credit > gross)
    throw new Error("Token-2022 fee balance delta exceeds the Pump receipt");
  return credit;
}
