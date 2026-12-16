import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ComputeBudgetProgram,
  Keypair,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
  TransactionMessage,
} from "@solana/web3.js";
import { sameAfterWalletAdjustments } from "../src/solana/wallet-adjustments.ts";

const payer = Keypair.generate().publicKey;
const blockhash = Keypair.generate().publicKey.toBase58();
const lighthouse = new PublicKey("L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95");
const transfer = SystemProgram.transfer({ fromPubkey: payer, toPubkey: Keypair.generate().publicKey, lamports: 5 });
const guard = (data: number) =>
  new TransactionInstruction({ programId: lighthouse, keys: [{ pubkey: payer, isSigner: false, isWritable: false }], data: Buffer.from([data]) });

const compile = (...instructions: TransactionInstruction[]) =>
  new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions }).compileToV0Message().serialize();

test("wallet guards and fee settings are allowed, anything else is not", () => {
  const prepared = compile(ComputeBudgetProgram.setComputeUnitLimit({ units: 100_000 }), transfer);
  assert.equal(sameAfterWalletAdjustments(prepared, prepared), true);
  // Guards before and after, a rewritten limit and an added price.
  assert.equal(sameAfterWalletAdjustments(prepared, compile(
    guard(1), ComputeBudgetProgram.setComputeUnitLimit({ units: 250_000 }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 9_000 }), transfer, guard(2),
  )), true);
  // A changed amount, an added transfer, a removed instruction and a different blockhash are rejected.
  const other = SystemProgram.transfer({ fromPubkey: payer, toPubkey: transfer.keys[1].pubkey, lamports: 6 });
  assert.equal(sameAfterWalletAdjustments(prepared, compile(guard(1), other)), false);
  const extra = SystemProgram.transfer({ fromPubkey: payer, toPubkey: Keypair.generate().publicKey, lamports: 1 });
  assert.equal(sameAfterWalletAdjustments(prepared, compile(transfer, extra)), false);
  assert.equal(sameAfterWalletAdjustments(prepared, compile(guard(1))), false);
  const later = new TransactionMessage({ payerKey: payer, recentBlockhash: Keypair.generate().publicKey.toBase58(), instructions: [transfer] })
    .compileToV0Message().serialize();
  assert.equal(sameAfterWalletAdjustments(prepared, later), false);
  assert.equal(sameAfterWalletAdjustments(prepared, new Uint8Array([1, 2, 3])), false);
});
