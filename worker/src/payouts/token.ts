import {
  calculateFee,
  ExtensionType,
  getEpochFee,
  getTypeLen,
  getTransferFeeConfig,
  getTransferFeeAmount,
  LENGTH_SIZE,
  TYPE_SIZE,
  type Account,
  TOKEN_2022_PROGRAM_ID,
  unpackAccount,
  unpackMint,
} from "@solana/spl-token";
import type { AccountInfo, Connection, PublicKey } from "@solana/web3.js";

const MINT_EXTENSIONS = new Set([
  ExtensionType.TransferFeeConfig,
  ExtensionType.MetadataPointer,
  ExtensionType.TokenMetadata,
]);
const ACCOUNT_EXTENSIONS = new Set([
  ExtensionType.ImmutableOwner,
  ExtensionType.TransferFeeAmount,
]);

export interface PayoutTransferFee {
  readonly epoch: number;
  readonly basisPoints: number;
  readonly maximumFeeBaseUnits: string;
}

function checkExtensions(data: Buffer, supported: Set<ExtensionType>) {
  const seen = new Set<ExtensionType>();
  const headerSize = TYPE_SIZE + LENGTH_SIZE;
  for (let offset = 0; offset < data.length;) {
    if (offset + headerSize > data.length)
      throw new Error("Payout token has a truncated extension header");
    const type = data.readUInt16LE(offset);
    const length = data.readUInt16LE(offset + TYPE_SIZE);
    offset += headerSize + length;
    if (
      offset > data.length ||
      seen.has(type) ||
      !supported.has(type) ||
      (type !== ExtensionType.TokenMetadata && length !== getTypeLen(type))
    )
      throw new Error("Payout token has unsupported or malformed extensions");
    seen.add(type);
  }
}

export function checkedTokenAccount(
  address: PublicKey,
  info: AccountInfo<Buffer> | null,
  program: PublicKey,
  mint: PublicKey,
  owner: PublicKey,
) {
  if (!info || info.executable || !info.owner.equals(program))
    throw new Error(
      "Payout token account is missing or has the wrong token program",
    );
  const account = unpackAccount(address, info, program);
  if (
    !account.mint.equals(mint) ||
    !account.owner.equals(owner) ||
    !account.isInitialized ||
    account.isFrozen
  )
    throw new Error("Payout token account has the wrong mint, owner or state");
  if (program.equals(TOKEN_2022_PROGRAM_ID))
    checkExtensions(account.tlvData, ACCOUNT_EXTENSIONS);
  return account;
}

export function checkTransferFeeAccount(account: Account) {
  if (!getTransferFeeAmount(account))
    throw new Error(
      "The payout token account lacks its transfer fee extension",
    );
}

function verifyFeeExpectation(
  actual: PayoutTransferFee | null,
  expected: PayoutTransferFee | null | undefined,
) {
  if (
    expected !== undefined &&
    (actual?.epoch !== expected?.epoch ||
      actual?.basisPoints !== expected?.basisPoints ||
      actual?.maximumFeeBaseUnits !== expected?.maximumFeeBaseUnits)
  )
    throw new Error("Payout transfer fee context is stale");
}

export async function inspectPayoutTokenMint(
  connection: Connection,
  address: PublicKey,
  info: AccountInfo<Buffer> | null,
  program: PublicKey,
  decimals: number,
  slot: number,
  expectedFee: PayoutTransferFee | null | undefined,
) {
  if (!info || info.executable || !info.owner.equals(program))
    throw new Error(
      "Payout mint has the wrong token program or does not exist",
    );
  const mint = unpackMint(address, info, program);
  if (!mint.isInitialized || mint.decimals !== decimals)
    throw new Error(
      "Payout mint decimals or state do not match the compiled plan",
    );
  if (program.equals(TOKEN_2022_PROGRAM_ID))
    checkExtensions(mint.tlvData, MINT_EXTENSIONS);
  const feeConfig = program.equals(TOKEN_2022_PROGRAM_ID)
    ? getTransferFeeConfig(mint)
    : null;
  if (!feeConfig) {
    verifyFeeExpectation(null, expectedFee);
    return { transferFee: null, feeFor: () => 0n };
  }

  const epoch = await connection.getEpochInfo({
    commitment: "finalized",
    minContextSlot: slot,
  });
  if (
    !Number.isSafeInteger(epoch.epoch) ||
    epoch.epoch < 0 ||
    !Number.isSafeInteger(epoch.absoluteSlot) ||
    !Number.isSafeInteger(epoch.slotIndex) ||
    epoch.slotIndex < 0 ||
    !Number.isSafeInteger(epoch.slotsInEpoch) ||
    epoch.slotIndex >= epoch.slotsInEpoch ||
    epoch.slotIndex > epoch.absoluteSlot ||
    epoch.absoluteSlot < slot ||
    epoch.absoluteSlot - epoch.slotIndex > slot
  ) {
    throw new Error("Payout transfer fee context is stale");
  }
  const fee = getEpochFee(feeConfig, BigInt(epoch.epoch));
  if (fee.transferFeeBasisPoints > 10_000)
    throw new Error("Payout mint has invalid transfer fee basis points");
  const transferFee = {
    epoch: epoch.epoch,
    basisPoints: fee.transferFeeBasisPoints,
    maximumFeeBaseUnits: fee.maximumFee.toString(),
  };
  verifyFeeExpectation(transferFee, expectedFee);
  return { transferFee, feeFor: (amount: bigint) => calculateFee(fee, amount) };
}
