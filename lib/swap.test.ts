import assert from "node:assert/strict";
import test from "node:test";
import { encodeAbiParameters, encodeEventTopics, erc20Abi, pad, parseUnits, type Address, type Hex } from "viem";
import { checkTx, type GuardContext, type GuardTx } from "./guard.ts";
import { buildSwapTx, executeSwap, slippageFor, SwapRefusal, type SwapClient, type SwapInput } from "./swap.ts";

const OWNER: Address = "0x1111111111111111111111111111111111111111";
const WALLET: Address = "0x2222222222222222222222222222222222222222";
const USDC: Address = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const NVDA: Address = "0xb20000000000000000000078ee7ce2fE4908108C";
const ROUTER: Address = "0x5555555555555555555555555555555555555555";
const POOL: Address = "0x6666666666666666666666666666666666666666";
const SUFFIX: Hex = "0x62635f66316e387874646f0b0080218021802180218021802180218021";
const NOW = 1_800_000_000;
const token = { symbol: "NVDAc", address: NVDA, decimals: 8 };

const guard: GuardContext = {
  owner: OWNER,
  agentWallet: WALLET,
  usdc: USDC,
  tokens: [{ ...token, priceUsdc: 98, pool: POOL }],
  router: ROUTER,
  maxTradeUsdc: parseUnits("25", 6),
  maxSlippageBps: 100,
  nowSeconds: NOW,
  dataSuffix: SUFFIX,
};

const input = (over: Partial<SwapInput> = {}): SwapInput => ({
  side: "buy",
  amountIn: parseUnits("20", 6),
  token,
  usdc: USDC,
  router: ROUTER,
  pool: POOL,
  wallet: WALLET,
  priceUsdc: 98,
  gapBps: -200,
  maxSlippageBps: 100,
  pausedFeatures: [],
  dataSuffix: SUFFIX,
  nowSeconds: NOW,
  guard,
  ...over,
});

function transferLog(tokenAddress: Address, from: Address, to: Address, value: bigint) {
  return {
    address: tokenAddress,
    topics: encodeEventTopics({ abi: erc20Abi, eventName: "Transfer", args: { from, to } }),
    data: encodeAbiParameters([{ type: "uint256" }], [value]),
  };
}

type FakeOptions = {
  /** false answers no; "unreadable" reverts the way NVDAc does. */
  authorized?: boolean | "unreadable";
  allowance?: bigint;
  callFails?: boolean;
  status?: "success" | "reverted";
  logs?: ReturnType<typeof transferLog>[];
};

function fake(options: FakeOptions = {}) {
  const sent: GuardTx[] = [];
  const client = {
    readContract: async ({ functionName }: { functionName: string }) => {
      if (functionName === "isAuthorized") {
        if (options.authorized === "unreadable") throw new Error("reverted");
        return options.authorized ?? true;
      }
      if (functionName === "allowance") return options.allowance ?? 0n;
      throw new Error(`unexpected read ${functionName}`);
    },
    call: async () => {
      if (options.callFails) throw new Error("execution reverted");
      return { data: "0x" };
    },
    waitForTransactionReceipt: async () => ({
      status: options.status ?? "success",
      gasUsed: 150_000n,
      effectiveGasPrice: 1_000_000n,
      logs: options.logs ?? [],
    }),
  } as unknown as SwapClient;
  // Runs the real guard, as sendGuarded does.
  const send = async (tx: GuardTx): Promise<Hex> => {
    const verdict = checkTx(tx, guard);
    if (!verdict.ok) throw new SwapRefusal(`Guard refused: ${verdict.reason}`);
    sent.push(tx);
    return `0x${String(sent.length).padStart(64, "0")}` as Hex;
  };
  return { deps: { client, send }, sent };
}

test("slippage is the limit, but never more than the gap", () => {
  assert.equal(slippageFor(-200, 100), 100);
  assert.equal(slippageFor(150, 300), 150);
  assert.equal(slippageFor(0.2, 100), 1);
});

test("a trade with no gap to chase gets the configured limit, not 1 bp", () => {
  assert.equal(slippageFor(0, 100), 100);
  assert.equal(slippageFor(0, 50), 50);
});

test("a built swap passes the guard, with and without the Builder Code", () => {
  for (const side of ["buy", "sell"] as const) {
    const amountIn = side === "buy" ? parseUnits("20", 6) : 10_000_000n;
    for (const dataSuffix of [SUFFIX, null]) {
      const tx = buildSwapTx({ side, amountIn, token, usdc: USDC, router: ROUTER, pool: POOL, wallet: WALLET, priceUsdc: 98, slippageBps: 100, nowSeconds: NOW, dataSuffix });
      assert.deepEqual(checkTx(tx, guard), { ok: true, kind: "swap" }, `${side} suffix=${dataSuffix}`);
      assert.equal(tx.data!.endsWith(SUFFIX.slice(2)), dataSuffix !== null);
    }
  }
});

test("a swap with a suffix the guard does not know is refused", () => {
  const tx = buildSwapTx({ side: "buy", amountIn: 1_000_000n, token, usdc: USDC, router: ROUTER, pool: POOL, wallet: WALLET, priceUsdc: 98, slippageBps: 100, nowSeconds: NOW, dataSuffix: "0xabcdef" });
  assert.equal(checkTx(tx, guard).ok, false);
});

test("a paused token is refused before anything is sent", async () => {
  const { deps, sent } = fake();
  await assert.rejects(executeSwap(deps, input({ pausedFeatures: ["transfer"] })), /paused/);
  assert.equal(sent.length, 0);
});

test("isAuthorized false is refused before anything is sent", async () => {
  const { deps, sent } = fake({ authorized: false });
  await assert.rejects(executeSwap(deps, input()), /isAuthorized/);
  assert.equal(sent.length, 0);
});

test("an unreadable isAuthorized does not refuse: the simulation decides", async () => {
  const ok = fake({ authorized: "unreadable", allowance: parseUnits("25", 6) });
  assert.equal((await executeSwap(ok.deps, input())).status, "filled");
  const blocked = fake({ authorized: "unreadable", allowance: parseUnits("25", 6), callFails: true });
  await assert.rejects(executeSwap(blocked.deps, input()), /would revert/);
  assert.equal(blocked.sent.length, 0);
});

test("no pool means no swap", async () => {
  const { deps, sent } = fake();
  await assert.rejects(executeSwap(deps, input({ pool: null })), /No USDC pool/);
  assert.equal(sent.length, 0);
});

test("no router means no swap", async () => {
  const { deps, sent } = fake();
  await assert.rejects(executeSwap(deps, input({ router: null })), /AERODROME_CL_ROUTER/);
  assert.equal(sent.length, 0);
});

test("a buy approves first, swaps, and reads the fill from the receipt", async () => {
  const usdcOut = parseUnits("20", 6);
  const tokenIn = 20_408_163n;
  const { deps, sent } = fake({
    logs: [transferLog(USDC, WALLET, OWNER, usdcOut), transferLog(NVDA, OWNER, WALLET, tokenIn)],
  });
  const result = await executeSwap(deps, input());
  assert.equal(sent.length, 2);
  assert.equal(sent[0].to, USDC);
  assert.equal(sent[1].to, ROUTER);
  assert.equal(result.status, "filled");
  if (result.status === "filled") {
    assert.equal(result.usdcAmount, usdcOut);
    assert.equal(result.tokenAmount, tokenIn);
    assert.equal(result.gasCostWei, 150_000n * 1_000_000n);
  }
});

test("enough allowance skips the approval", async () => {
  const { deps, sent } = fake({ allowance: parseUnits("25", 6) });
  await executeSwap(deps, input());
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, ROUTER);
});

test("a swap that would revert is refused and nothing is sent", async () => {
  const { deps, sent } = fake({ allowance: parseUnits("25", 6), callFails: true });
  await assert.rejects(executeSwap(deps, input()), /would revert/);
  assert.equal(sent.length, 0);
});

test("an onchain revert comes back as reverted, not filled", async () => {
  const { deps } = fake({ allowance: parseUnits("25", 6), status: "reverted" });
  const result = await executeSwap(deps, input());
  assert.equal(result.status, "reverted");
});
