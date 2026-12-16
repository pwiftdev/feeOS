import { ComputeBudgetProgram, PublicKey, TransactionMessage, VersionedMessage } from "@solana/web3.js";

// Wallets such as Phantom and Solflare add Lighthouse guard instructions, and often rewrite the
// compute budget, before they sign. Guards only assert account state and the compute budget only
// sets the compute limit and priority fee; neither can move funds or change what the program does.
const LIGHTHOUSE = new PublicKey("L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95");

function readable(message: Uint8Array) {
  const parsed = VersionedMessage.deserialize(message);
  if (parsed.version !== 0 || parsed.addressTableLookups.length || parsed.header.numRequiredSignatures !== 1)
    throw new Error("unsupported message");
  return TransactionMessage.decompile(parsed);
}

// True when `signed` is the prepared message with nothing but wallet guards and fee settings
// changed: same fee payer, blockhash and signer, and every other instruction identical in order.
export function sameAfterWalletAdjustments(prepared: Uint8Array, signed: Uint8Array) {
  if (Buffer.from(prepared).equals(Buffer.from(signed))) return true;
  try {
    const before = readable(prepared);
    const after = readable(signed);
    if (!before.payerKey.equals(after.payerKey) || before.recentBlockhash !== after.recentBlockhash) return false;
    const adjustable = (program: PublicKey) => program.equals(LIGHTHOUSE) || program.equals(ComputeBudgetProgram.programId);
    const expected = before.instructions.filter(({ programId }) => !programId.equals(ComputeBudgetProgram.programId));
    const kept = after.instructions.filter(({ programId }) => !adjustable(programId));
    const shape = ({ programId, keys, data }: (typeof expected)[number]) =>
      `${programId.toBase58()}|${keys.map(({ pubkey, isSigner }) => `${pubkey.toBase58()}:${isSigner}`).join(",")}|${Buffer.from(data).toString("hex")}`;
    return kept.length === expected.length && kept.every((instruction, index) => shape(instruction) === shape(expected[index]));
  } catch {
    return false;
  }
}
