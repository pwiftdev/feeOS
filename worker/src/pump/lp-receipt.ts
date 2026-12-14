import {
  burnInstructionData,
  TOKEN_2022_PROGRAM_ID,
  TokenInstruction,
} from "@solana/spl-token";
import { lpMintAta, lpMintPda } from "@pump-fun/pump-swap-sdk";
import { PublicKey, type VersionedTransactionResponse } from "@solana/web3.js";

export function verifyLpBurn(
  receipt: VersionedTransactionResponse,
  plan: { pool: string; owner: string; amount: bigint },
) {
  if (!receipt.meta || receipt.meta.err || plan.amount <= 0n)
    throw new Error("Missing successful LP burn receipt");
  const message = receipt.transaction.message;
  const keys = message.getAccountKeys({
    accountKeysFromLookups: receipt.meta.loadedAddresses,
  });
  const owner = new PublicKey(plan.owner);
  const mint = lpMintPda(new PublicKey(plan.pool));
  const account = lpMintAta(mint, owner);
  const burns = message.compiledInstructions.filter((ix) => {
    const [accountIndex, mintIndex, ownerIndex] = ix.accountKeyIndexes;
    if (
      !keys.get(ix.programIdIndex)?.equals(TOKEN_2022_PROGRAM_ID) ||
      ix.data.length !== burnInstructionData.span ||
      ix.accountKeyIndexes.length !== 3 ||
      !keys.get(accountIndex)?.equals(account) ||
      !keys.get(mintIndex)?.equals(mint) ||
      !keys.get(ownerIndex)?.equals(owner) ||
      !message.isAccountSigner(ownerIndex)
    )
      return false;
    return (
      burnInstructionData.decode(Buffer.from(ix.data)).instruction ===
      TokenInstruction.Burn
    );
  });
  if (
    burns.length !== 1 ||
    burnInstructionData.decode(Buffer.from(burns[0].data)).amount !==
      plan.amount
  ) {
    throw new Error(
      "LP burn does not match the journaled mint, owner and amount",
    );
  }
  return plan.amount;
}
