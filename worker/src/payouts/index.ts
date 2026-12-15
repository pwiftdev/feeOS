import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  createTransferCheckedWithFeeInstruction,
  getAssociatedTokenAddressSync,
  NATIVE_MINT,
} from "@solana/spl-token";
import {
  PublicKey,
  SystemProgram,
  type AccountInfo,
  type Connection,
  type TransactionInstruction,
} from "@solana/web3.js";
import { allocateWorkflow, type CompiledWorkflow } from "../workflows/index.ts";
import { isEd25519WalletKey } from "../solana/signatures.ts";
import { validatePayoutPacket } from "./packet.ts";
import {
  checkedTokenAccount,
  checkTransferFeeAccount,
  inspectPayoutTokenMint,
  type PayoutTransferFee,
} from "./token.ts";

export type { PayoutTransferFee } from "./token.ts";

export interface PayoutInput {
  readonly plan: CompiledWorkflow;
  readonly revenueWallet: PublicKey;
  readonly feePayer: PublicKey;
  readonly totalBaseUnits: string | bigint;
  readonly minContextSlot?: number;
  readonly expectedTransferFee?: PayoutTransferFee | null;
}

interface PayoutAllocation {
  address: string;
  basisPoints: number;
  amountBaseUnits: string;
  destination: string;
  feeBaseUnits: string;
  netBaseUnits: string;
}

export interface PayoutPlan {
  readonly instructions: TransactionInstruction[];
  readonly requiredSigners: PublicKey[];
  readonly minContextSlot: number;
  readonly packetBytes: number;
  readonly planHash: string;
  readonly sourceAccount: string;
  readonly grossBaseUnits: string;
  readonly feeBaseUnits: string;
  readonly netBaseUnits: string;
  readonly payouts: PayoutAllocation[];
  readonly transferFee: PayoutTransferFee | null;
}

function checkWallet(
  key: PublicKey,
  info: AccountInfo<Buffer> | null,
  label: string,
) {
  if (
    key.equals(PublicKey.default) ||
    !isEd25519WalletKey(key) ||
    (info &&
      (info.executable ||
        !info.owner.equals(SystemProgram.programId) ||
        info.data.length !== 0))
  ) {
    throw new Error(`${label} must be a system wallet`);
  }
}

function balance(info: AccountInfo<Buffer> | null) {
  const amount = info?.lamports ?? 0;
  if (!Number.isSafeInteger(amount) || amount < 0)
    throw new Error("Payout SOL balance is outside the safe RPC range");
  return BigInt(amount);
}

async function getSnapshot(
  connection: Connection,
  accounts: PublicKey[],
  minContextSlot?: number,
) {
  const keys = [
    ...new Map(accounts.map((key) => [key.toBase58(), key])).values(),
  ];
  const snapshot = await connection.getMultipleAccountsInfoAndContext(keys, {
    commitment: "finalized",
    minContextSlot,
  });
  const slot = snapshot.context.slot;
  if (
    !Number.isSafeInteger(slot) ||
    slot < (minContextSlot ?? 0) ||
    snapshot.value.length !== keys.length
  ) {
    throw new Error("Payout account snapshot is stale or incomplete");
  }
  const info = new Map(
    keys.map((key, index) => [key.toBase58(), snapshot.value[index]]),
  );
  return { slot, get: (key: PublicKey) => info.get(key.toBase58()) ?? null };
}

export async function planPayout(
  connection: Connection,
  input: PayoutInput,
): Promise<PayoutPlan> {
  const {
    plan,
    revenueWallet: owner,
    feePayer: payer,
    totalBaseUnits,
    minContextSlot,
    expectedTransferFee,
  } = input;
  if (
    minContextSlot !== undefined &&
    (!Number.isSafeInteger(minContextSlot) || minContextSlot < 0)
  )
    throw new Error("Payout minimum context slot is invalid");
  checkWallet(owner, null, "Revenue wallet");
  checkWallet(payer, null, "Fee payer");

  const allocation = allocateWorkflow(plan, totalBaseUnits);
  const total = BigInt(totalBaseUnits);
  if (total === 0n)
    throw new Error("An atomic payout must transfer a positive amount");
  if (
    allocation.some(({ address }) => address === owner.toBase58()) ||
    owner.toBase58() === plan.projectMint ||
    owner.toBase58() === plan.quoteMint
  ) {
    throw new Error(
      "Payout cannot transfer back into the revenue wallet or use a mint as its owner",
    );
  }

  const mint = new PublicKey(plan.quoteMint);
  const program = new PublicKey(plan.quoteTokenProgram);
  const native = mint.equals(NATIVE_MINT);
  const getDestination = (wallet: PublicKey) =>
    native
      ? wallet
      : getAssociatedTokenAddressSync(mint, wallet, false, program);
  const source = getDestination(owner);
  const recipients = allocation.map((item) => {
    const wallet = new PublicKey(item.address);
    return {
      ...item,
      wallet,
      destination: getDestination(wallet),
      amount: BigInt(item.amountBaseUnits),
    };
  });
  const spending = recipients.filter(({ amount }) => amount > 0n);
  const accounts = [
    payer,
    owner,
    ...(native ? [] : [mint, source]),
    ...spending.flatMap(({ wallet, destination }) =>
      native ? [wallet] : [wallet, destination],
    ),
  ];
  const snapshot = await getSnapshot(connection, accounts, minContextSlot);
  checkWallet(owner, snapshot.get(owner), "Revenue wallet");
  checkWallet(payer, snapshot.get(payer), "Fee payer");
  const payerBalance = balance(snapshot.get(payer));
  if (payerBalance === 0n)
    throw new Error("Fee payer has no SOL for network fees or account rent");
  spending.forEach(({ wallet }) =>
    checkWallet(wallet, snapshot.get(wallet), "Recipient"),
  );

  let transferFee: PayoutTransferFee | null = null;
  let feeFor: (amount: bigint) => bigint = () => 0n;
  if (native) {
    if (expectedTransferFee)
      throw new Error("Payout transfer fee context is stale");
    const available = balance(snapshot.get(owner));
    if (total > available || (owner.equals(payer) && total === available))
      throw new Error("Revenue wallet has insufficient SOL for this payout");
  } else {
    const sourceAccount = checkedTokenAccount(
      source,
      snapshot.get(source),
      program,
      mint,
      owner,
    );
    if (sourceAccount.amount < total)
      throw new Error(
        "Revenue token account has insufficient funds for this payout",
      );
    ({ transferFee, feeFor } = await inspectPayoutTokenMint(
      connection,
      mint,
      snapshot.get(mint),
      program,
      plan.quoteDecimals,
      snapshot.slot,
      expectedTransferFee,
    ));
    if (transferFee) checkTransferFeeAccount(sourceAccount);
  }

  const instructions: TransactionInstruction[] = [];
  let aggregateFee = 0n;
  const payouts = recipients.map(
    ({
      address,
      basisPoints,
      amountBaseUnits,
      wallet,
      destination,
      amount,
    }) => {
      const fee = feeFor(amount);
      if (amount > 0n) {
        if (fee >= amount)
          throw new Error(
            "A payout transfer fee would leave a recipient with zero tokens",
          );
        if (native)
          instructions.push(
            SystemProgram.transfer({
              fromPubkey: owner,
              toPubkey: destination,
              lamports: amount,
            }),
          );
        else {
          const existing = snapshot.get(destination);
          if (existing) {
            const account = checkedTokenAccount(
              destination,
              existing,
              program,
              mint,
              wallet,
            );
            if (transferFee) checkTransferFeeAccount(account);
          } else
            instructions.push(
              createAssociatedTokenAccountIdempotentInstruction(
                payer,
                destination,
                wallet,
                mint,
                program,
              ),
            );
          instructions.push(
            transferFee
              ? createTransferCheckedWithFeeInstruction(
                  source,
                  mint,
                  destination,
                  owner,
                  amount,
                  plan.quoteDecimals,
                  fee,
                  [],
                  program,
                )
              : createTransferCheckedInstruction(
                  source,
                  mint,
                  destination,
                  owner,
                  amount,
                  plan.quoteDecimals,
                  [],
                  program,
                ),
          );
        }
      }
      aggregateFee += fee;
      return {
        address,
        basisPoints,
        amountBaseUnits,
        destination: destination.toBase58(),
        feeBaseUnits: fee.toString(),
        netBaseUnits: (amount - fee).toString(),
      };
    },
  );
  return {
    ...validatePayoutPacket(payer, owner, instructions),
    instructions,
    minContextSlot: snapshot.slot,
    planHash: plan.planHash,
    sourceAccount: source.toBase58(),
    grossBaseUnits: total.toString(),
    feeBaseUnits: aggregateFee.toString(),
    netBaseUnits: (total - aggregateFee).toString(),
    payouts,
    transferFee,
  };
}
