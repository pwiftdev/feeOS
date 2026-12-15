import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AccountLayout,
  AccountState,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  decodeTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
  MintLayout,
  NATIVE_MINT,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import {
  Keypair,
  PublicKey,
  SystemProgram,
  type AccountInfo,
  type Connection,
} from "@solana/web3.js";
import { planFeeTreasury } from "../src/operations/fee-treasury.ts";
import { compileFeeProfile } from "../src/workflows/fee-profile.ts";
import { USDC_MINT } from "../src/workflows/plan.ts";

const mint = Keypair.generate().publicKey;
const revenueWallet = Keypair.generate().publicKey;
const feePayer = Keypair.generate().publicKey;
const treasuryWallet = Keypair.generate().publicKey;
const customMint = Keypair.generate().publicKey;
const usdc = new PublicKey(USDC_MINT);
const profile = {
  mint: mint.toBase58(),
  treasuryWallet: treasuryWallet.toBase58(),
};
const usdcSource = getAssociatedTokenAddressSync(usdc, revenueWallet);
const usdcDestination = getAssociatedTokenAddressSync(usdc, treasuryWallet);
const noRpc = new Proxy({} as Connection, {
  get: () => assert.fail("This treasury plan should need no RPC calls"),
});
const minContextSlot = 140;

function input(
  quoteMint: PublicKey,
  quoteTokenProgram = TOKEN_PROGRAM_ID,
  quoteDecimals = 6,
) {
  const { plan } = compileFeeProfile(
    profile,
    {
      mint: profile.mint,
      quoteMint: quoteMint.toBase58(),
      quoteTokenProgram: quoteTokenProgram.toBase58(),
      quoteDecimals,
    },
    revenueWallet.toBase58(),
  );
  return {
    profile,
    plan,
    revenueWallet,
    feePayer,
    totalBaseUnits: "100",
    minContextSlot,
  };
}

function usdcFixture(amount = 100n, slot = 150) {
  const mintData = Buffer.alloc(MintLayout.span);
  MintLayout.encode(
    {
      mintAuthorityOption: 0,
      mintAuthority: PublicKey.default,
      supply: 10_000n,
      decimals: 6,
      isInitialized: true,
      freezeAuthorityOption: 0,
      freezeAuthority: PublicKey.default,
    },
    mintData,
  );
  const data = Buffer.alloc(AccountLayout.span);
  AccountLayout.encode(
    {
      mint: usdc,
      owner: revenueWallet,
      amount,
      delegateOption: 0,
      delegate: PublicKey.default,
      state: AccountState.Initialized,
      isNativeOption: 0,
      isNative: 0n,
      delegatedAmount: 0n,
      closeAuthorityOption: 0,
      closeAuthority: PublicKey.default,
    },
    data,
  );
  function account(owner: PublicKey, data: Buffer): AccountInfo<Buffer> {
    return { owner, data, executable: false, lamports: 10_000 };
  }
  const accounts = new Map([
    [feePayer.toBase58(), account(SystemProgram.programId, Buffer.alloc(0))],
    [usdc.toBase58(), account(TOKEN_PROGRAM_ID, mintData)],
    [usdcSource.toBase58(), account(TOKEN_PROGRAM_ID, data)],
  ]);
  return {
    async getMultipleAccountsInfoAndContext(
      keys: PublicKey[],
      config: unknown,
    ) {
      assert.deepEqual(config, { commitment: "finalized", minContextSlot });
      return {
        context: { slot },
        value: keys.map((address) => accounts.get(address.toBase58()) ?? null),
      };
    },
  } as unknown as Connection;
}

test("$FEE transfers only the Treasury's allocated canonical USDC to the configured wallet", async () => {
  const request = input(usdc);
  const result = await planFeeTreasury(usdcFixture(), request);
  assert.equal(result.kind, "transfer_usdc");
  assert.equal(result.planHash, request.plan.planHash);
  assert.equal(result.basisPoints, 2_000);
  assert.equal(result.quoteBudgetBaseUnits, "20");
  assert.equal(result.source.account, usdcSource.toBase58());
  assert.deepEqual(result.destination, {
    wallet: profile.treasuryWallet,
    account: usdcDestination.toBase58(),
    mint: USDC_MINT,
    tokenProgram: TOKEN_PROGRAM_ID.toBase58(),
    decimals: 6,
  });
  assert.deepEqual(result.payout.requiredSigners, [feePayer, revenueWallet]);
  assert.equal(result.payout.grossBaseUnits, "20");
  assert.equal(result.payout.netBaseUnits, "20");
  assert.equal(result.payout.feeBaseUnits, "0");
  assert.equal(result.payout.instructions.length, 2);
  const [createAta, transfer] = result.payout.instructions;
  assert(createAta.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID));
  assert(createAta.keys[0].pubkey.equals(feePayer));
  assert(createAta.keys[1].pubkey.equals(usdcDestination));
  const decoded = decodeTransferCheckedInstruction(transfer);
  assert(decoded.keys.source.pubkey.equals(usdcSource));
  assert(decoded.keys.destination.pubkey.equals(usdcDestination));
  assert(decoded.keys.owner.pubkey.equals(revenueWallet));
  assert(decoded.keys.mint.pubkey.equals(usdc));
  assert.equal(decoded.data.amount, 20n);
  assert.equal(decoded.data.decimals, 6);
});

test("$FEE reports the exact swap requirement for SOL and arbitrary Token-2022 quotes", async () => {
  for (const [mint, program, decimals] of [
    [NATIVE_MINT, TOKEN_PROGRAM_ID, 9],
    [customMint, TOKEN_2022_PROGRAM_ID, 8],
  ] as const) {
    const request = input(mint, program, decimals);
    const result = await planFeeTreasury(noRpc, request);
    assert.equal(result.kind, "swap_required");
    assert.equal(result.planHash, request.plan.planHash);
    assert.equal(result.destination.mint, USDC_MINT);
    assert.equal(result.destination.account, usdcDestination.toBase58());
    assert.deepEqual(result.source, {
      wallet: revenueWallet.toBase58(),
      account: mint.equals(NATIVE_MINT)
        ? revenueWallet.toBase58()
        : getAssociatedTokenAddressSync(
            mint,
            revenueWallet,
            false,
            program,
          ).toBase58(),
      mint: mint.toBase58(),
      tokenProgram: program.toBase58(),
      decimals,
    });
    assert.equal(result.quoteBudgetBaseUnits, "20");
    assert(!Object.hasOwn(result, "payout"));
  }
});

test("$FEE treasury accepts only the pinned mint and wallet and rejects mutated strategy terms", async () => {
  const request = input(usdc);
  const substituted = {
    ...profile,
    treasuryWallet: Keypair.generate().publicKey.toBase58(),
  };
  const { plan } = compileFeeProfile(
    substituted,
    {
      mint: profile.mint,
      quoteMint: USDC_MINT,
      quoteTokenProgram: TOKEN_PROGRAM_ID.toBase58(),
      quoteDecimals: 6,
    },
    revenueWallet.toBase58(),
  );
  await assert.rejects(
    planFeeTreasury(noRpc, { ...request, plan }),
    /configured mint or treasury wallet/,
  );
  await assert.rejects(
    planFeeTreasury(noRpc, {
      ...request,
      profile: { ...profile, mint: Keypair.generate().publicKey.toBase58() },
    }),
    /configured mint or treasury wallet/,
  );
  await assert.rejects(
    planFeeTreasury(noRpc, {
      ...request,
      plan: {
        ...request.plan,
        treasuryMint: customMint.toBase58() as typeof USDC_MINT,
      },
    }),
    /strategy hash/,
  );
  await assert.rejects(
    planFeeTreasury(noRpc, {
      ...request,
      plan: {
        ...request.plan,
        treasuryAction: "swap_to_usdc",
      },
    }),
    /strategy hash/,
  );
  await assert.rejects(
    planFeeTreasury(noRpc, { ...request, feePayer: revenueWallet }),
    /separate SOL fee payer/,
  );
  await assert.rejects(
    planFeeTreasury(noRpc, { ...request, revenueWallet: treasuryWallet }),
    /vault address/,
  );
});

test("$FEE treasury skips zero allocation and reads finalized balances for direct funding limits", async () => {
  const request = input(usdc);
  const dust = await planFeeTreasury(noRpc, {
    ...request,
    totalBaseUnits: "3",
  });
  assert.equal(dust.kind, "no_transfer");
  assert.equal(dust.quoteBudgetBaseUnits, "0");
  assert(!Object.hasOwn(dust, "payout"));
  await assert.rejects(
    planFeeTreasury(usdcFixture(19n), request),
    /insufficient funds/,
  );
  await assert.rejects(
    planFeeTreasury(usdcFixture(100n, 139), request),
    /stale or incomplete/,
  );
});
