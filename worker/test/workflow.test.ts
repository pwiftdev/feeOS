import assert from "node:assert/strict";
import { test } from "node:test";
import {
  NATIVE_MINT,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { Keypair, PublicKey } from "@solana/web3.js";
import {
  allocateWorkflow,
  compileWorkflow,
  parseQuoteAmount,
  WorkflowValidationError,
  type CompiledWorkflow,
  type WorkflowContext,
} from "../src/workflows/index.ts";

function address(seed: number) {
  return Keypair.fromSeed(Buffer.alloc(32, seed)).publicKey.toBase58();
}

const legacyQuote = NATIVE_MINT.toBase58();
const dev = address(1);
const treasury = address(2);
const community = address(3);
const context: WorkflowContext = {
  projectMint: address(4),
  quoteMint: legacyQuote,
  quoteTokenProgram: TOKEN_PROGRAM_ID.toBase58(),
  quoteDecimals: 9,
  projectWallet: address(5),
};

function node(
  id: string,
  moduleType: string,
  x: number,
  extra: Record<string, unknown> = {},
) {
  return {
    id,
    type: moduleType === "vault" ? "vault" : "module",
    position: { x, y: 0 },
    data: { moduleType, label: id, enabled: true, ...extra } as Record<
      string,
      unknown
    >,
  };
}

function edge(source: string, target: string, handle: string | null = null) {
  return {
    id: `e_${source}_${target}`,
    source,
    target,
    sourceHandle: handle,
    targetHandle: null as string | null,
  };
}

function graph(shares = [50, 30, 20]) {
  const walletAddresses = [dev, treasury, community, address(6), address(7)];
  return {
    id: "wf_demo",
    version: 1,
    nodes: [
      node("m_src", "creator_fees", 0, {
        sourcePlatform: "Pump.fun",
        token: "SOL",
      }),
      node("m_vault", "vault", 290, { token: "SOL" }),
      node("m_split", "split", 570, {
        outputs: shares.map((pct, index) => ({
          id: `m_o${index}`,
          pct,
          label: `Branch ${index}`,
        })),
      }),
      ...shares.map((_, index) =>
        node(`m_d${index}`, "wallet", 880, {
          token: "SOL",
          address: walletAddresses[index],
        }),
      ),
    ],
    edges: [
      edge("m_src", "m_vault"),
      edge("m_vault", "m_split"),
      ...shares.map((_, index) =>
        edge("m_split", `m_d${index}`, `m_o${index}`),
      ),
    ],
  };
}

test("compiles the existing editor shape with wallet destinations and saved recipient references", () => {
  const draft = graph();
  draft.nodes[3].data = {
    moduleType: "wallet",
    label: "Dev",
    enabled: true,
    recipientId: "r_dev",
  };
  const outputs = draft.nodes[2].data.outputs as { recipientId?: string }[];
  outputs[0].recipientId = "r_dev";
  const plan = compileWorkflow(draft, {
    ...context,
    recipients: { r_dev: dev },
  });
  assert.equal(plan.schemaVersion, 1);
  assert.equal(plan.quoteMint, legacyQuote);
  assert.deepEqual(
    Object.fromEntries(
      plan.recipients.map(({ address, basisPoints }) => [address, basisPoints]),
    ),
    {
      [dev]: 5_000,
      [treasury]: 3_000,
      [community]: 2_000,
    },
  );
  assert.match(plan.planHash, /^[a-f0-9]{64}$/);
  assert.doesNotThrow(() =>
    compileWorkflow(graph([100]), { ...context, projectWallet: undefined }),
  );
  assert.equal(
    compileWorkflow(graph([20, 20, 20, 20, 20]), context).recipients.length,
    5,
  );
});

test("plan revisions track the project, quote and economic split independently of editor layout", () => {
  const draft = graph();
  const original = compileWorkflow(draft, context);
  draft.nodes.reverse().forEach((item, index) => {
    item.position = { x: index * 100, y: 100 };
    item.data.label = `Updated label ${index}`;
  });
  draft.edges.reverse();
  const split = draft.nodes.find(({ data }) => data.moduleType === "split");
  assert(split);
  (split.data.outputs as unknown[]).reverse();
  assert.deepEqual(compileWorkflow(draft, context), original);
  assert.notEqual(
    compileWorkflow(graph([35, 40, 25]), context).planHash,
    original.planHash,
  );
  assert.notEqual(
    compileWorkflow(draft, { ...context, projectMint: address(9) }).planHash,
    original.planHash,
  );

  const quoteMint = address(10);
  draft.nodes.forEach(({ data }) => {
    delete data.token;
  });
  const customQuote = {
    ...context,
    quoteMint,
    quoteTokenProgram: TOKEN_2022_PROGRAM_ID.toBase58(),
    quoteDecimals: 14,
  };
  const customPlan = compileWorkflow(draft, customQuote);
  assert.notEqual(customPlan.planHash, original.planHash);
  assert.equal(customPlan.quoteDecimals, 14);
  assert.throws(() => compileWorkflow(graph(), customQuote), /module asset/);
});

test("topology and action validation reject disconnected, duplicate, malformed and unsupported graphs", () => {
  const cases: [(draft: ReturnType<typeof graph>) => void, RegExp][] = [
    [
      (draft) => {
        draft.edges.pop();
      },
      /Connect the fee source/,
    ],
    [
      (draft) => {
        draft.edges[1].source = "m_d0";
      },
      /wallet paths/,
    ],
    [
      (draft) => {
        draft.edges[3].sourceHandle = "m_o0";
      },
      /wallet paths/,
    ],
    [
      (draft) => {
        draft.edges[1].targetHandle = "bad";
      },
      /one input/,
    ],
    [
      (draft) => {
        draft.edges[3].target = "m_d0";
      },
      /one input/,
    ],
    [
      (draft) => {
        draft.edges[3].id = draft.edges[2].id;
      },
      /unique IDs/,
    ],
    [
      (draft) => {
        draft.nodes[3].id = draft.nodes[4].id;
      },
      /node IDs/,
    ],
    [
      (draft) => {
        draft.nodes[3].data.moduleType = "squads";
      },
      /Only Pump/,
    ],
    [
      (draft) => {
        draft.nodes[3].data.amountMode = "percent";
      },
      /unsupported action settings/,
    ],
    [
      (draft) => {
        draft.nodes[3].data.enabled = false;
      },
      /must be enabled/,
    ],
    [
      (draft) => {
        draft.edges[3].sourceHandle = "unknown";
      },
      /wallet paths/,
    ],
    [
      (draft) => {
        draft.nodes[0].data.sourcePlatform = "Other platform";
      },
      /fee source must be Pump/,
    ],
    [
      (draft) => {
        draft.nodes[3].position.x = Number.NaN;
      },
      /finite numbers/,
    ],
    [
      (draft) => {
        (draft.nodes[2].data.outputs as { id: string }[])[1].id = "m_o0";
      },
      /output handles/,
    ],
  ];
  for (const [mutate, error] of cases) {
    const draft = graph();
    mutate(draft);
    assert.throws(() => compileWorkflow(draft, context), error);
  }
  assert.throws(() => compileWorkflow(null, context), WorkflowValidationError);
  assert.throws(
    () => compileWorkflow(graph([50, 25, 24.9]), context),
    /total 100%/,
  );
  assert.throws(
    () => compileWorkflow(graph([33.333, 33.333, 33.334]), context),
    /two decimal places/,
  );
  assert.throws(
    () => compileWorkflow(graph([0, 50, 50]), context),
    /positive whole basis points/,
  );
  const output = (
    graph().nodes[2].data.outputs as Record<string, unknown>[]
  )[0];
  output.basisPoints = 5_000;
  const draft = graph();
  (draft.nodes[2].data.outputs as Record<string, unknown>[])[0] = output;
  assert.doesNotThrow(() => compileWorkflow(draft, context));
  output.basisPoints = 5_001;
  assert.throws(() => compileWorkflow(draft, context), /must agree/);
});

test("rejects unsafe wallet destinations and stale recipient mappings", () => {
  const [pda] = PublicKey.findProgramAddressSync(
    [Buffer.from("fixture")],
    TOKEN_PROGRAM_ID,
  );
  for (const [value, pattern] of [
    [PublicKey.default.toBase58(), /on-curve wallet/],
    [pda.toBase58(), /on-curve wallet/],
    ["1nc1nerator11111111111111111111111111111111", /on-curve wallet/],
    [context.projectWallet, /vault address/],
    [community, /repeat a wallet/],
    ["not a Solana address", /on-curve wallet/],
  ] as const) {
    const draft = graph();
    draft.nodes[3].data.address = value;
    assert.throws(() => compileWorkflow(draft, context), pattern);
  }
  const draft = graph();
  draft.nodes[3].data.recipientId = "r_dev";
  assert.throws(
    () => compileWorkflow(draft, context),
    /missing from this project/,
  );
  assert.throws(
    () =>
      compileWorkflow(draft, { ...context, recipients: { r_dev: treasury } }),
    /consistent address/,
  );
});

test("allocates integer units exactly with largest remainders and stable wallet tie breaks", () => {
  const half = compileWorkflow(graph([50, 50]), context);
  const small = allocateWorkflow(half, 1n);
  assert.equal(small[0].amountBaseUnits, "1");
  assert.equal(small[1].amountBaseUnits, "0");
  assert(small[0].address < small[1].address);

  const thirds = compileWorkflow(graph([33.33, 33.33, 33.34]), context);
  assert.equal(
    allocateWorkflow(thirds, "1").find(({ address }) => address === community)
      ?.amountBaseUnits,
    "1",
  );
  for (const amount of [0n, 1n, 2n, 8n, 10_000n, (1n << 64n) - 1n]) {
    const paid = allocateWorkflow(thirds, amount);
    assert.equal(
      paid.reduce((sum, item) => sum + BigInt(item.amountBaseUnits), 0n),
      amount,
    );
    for (const payout of paid) {
      const floor = (amount * BigInt(payout.basisPoints)) / 10_000n;
      assert(
        BigInt(payout.amountBaseUnits) >= floor &&
          BigInt(payout.amountBaseUnits) <= floor + 1n,
      );
    }
  }
  const mismatched: CompiledWorkflow = {
    ...thirds,
    recipients: half.recipients,
  };
  assert.throws(() => allocateWorkflow(mismatched, "1"), /plan hash/);
  assert.throws(
    () =>
      allocateWorkflow(
        { ...thirds, schemaVersion: 2 } as unknown as CompiledWorkflow,
        "1",
      ),
    /plan version/,
  );
  for (const invalid of ["-1", "1.5", "01", " 1", "1\n", 1n << 64n]) {
    assert.throws(
      () => allocateWorkflow(thirds, invalid),
      WorkflowValidationError,
    );
  }
});

test("converts decimal strings into exact amounts using the quote mint's precision", () => {
  assert.equal(parseQuoteAmount("1.234567", 6), 1_234_567n);
  assert.equal(parseQuoteAmount("0.000000001", 9), 1n);
  assert.equal(parseQuoteAmount("18446744073.709551615", 9), (1n << 64n) - 1n);
  assert.equal(parseQuoteAmount(`0.${"0".repeat(254)}1`, 255), 1n);
  assert.equal(parseQuoteAmount("27", 0), 27n);
  for (const [invalid, decimals] of [
    ["1e-6", 6],
    ["0.0000001", 6],
    ["1.0", 0],
    ["01", 6],
    [" 1", 6],
    ["1\n", 6],
    [1, 6],
    ["1", 256],
    ["18446744073.709551616", 9],
  ] as const) {
    assert.throws(
      () => parseQuoteAmount(invalid, decimals),
      WorkflowValidationError,
    );
  }
});
