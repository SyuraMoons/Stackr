import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { encodeFunctionData, erc20Abi, getAddress, parseUnits, type Address, type Hex } from "viem";
import { checkTx, routerAbi, type GuardContext } from "./guard.ts";

const OWNER: Address = "0x1111111111111111111111111111111111111111";
const WALLET: Address = "0x2222222222222222222222222222222222222222";
const STRANGER: Address = "0x3333333333333333333333333333333333333333";
const USDC: Address = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const NVDA: Address = "0xb20000000000000000000078ee7ce2fE4908108C";
const OTHER: Address = "0x4444444444444444444444444444444444444444";
const ROUTER: Address = "0x5555555555555555555555555555555555555555";
const NOW = 1_800_000_000;

const ctx: GuardContext = {
  owner: OWNER,
  agentWallet: WALLET,
  usdc: USDC,
  tokens: [{ symbol: "NVDAc", address: NVDA, decimals: 8, priceUsdc: 200 }],
  router: ROUTER,
  maxTradeUsdc: parseUnits("25", 6),
  maxSlippageBps: 100,
  nowSeconds: NOW,
};

function transfer(to: Address, amount: bigint): Hex {
  return encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [to, amount] });
}
function approve(spender: Address, amount: bigint): Hex {
  return encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [spender, amount] });
}

type SwapOverrides = Partial<{
  tokenIn: Address;
  tokenOut: Address;
  tickSpacing: number;
  recipient: Address;
  deadline: bigint;
  amountIn: bigint;
  amountOutMinimum: bigint;
}>;
// Buying 10 USDC of NVDAc at 200 USDC gives 0.05 tokens, which is 5_000_000 base units.
function swap(overrides: SwapOverrides = {}): Hex {
  return encodeFunctionData({
    abi: routerAbi,
    functionName: "exactInputSingle",
    args: [
      {
        tokenIn: USDC,
        tokenOut: NVDA,
        tickSpacing: 10,
        recipient: WALLET,
        deadline: BigInt(NOW + 300),
        amountIn: parseUnits("10", 6),
        amountOutMinimum: 4_950_000n,
        sqrtPriceLimitX96: 0n,
        ...overrides,
      },
    ],
  });
}

test("allows withdrawing USDC to the owner", () => {
  assert.deepEqual(checkTx({ to: USDC, data: transfer(OWNER, 123n) }, ctx), { ok: true, kind: "withdraw" });
});

test("allows withdrawing a watched token to the owner, with no cap", () => {
  assert.deepEqual(checkTx({ to: NVDA, data: transfer(OWNER, parseUnits("1000", 8)) }, ctx), { ok: true, kind: "withdraw" });
});

test("allows sending ETH to the owner", () => {
  assert.deepEqual(checkTx({ to: OWNER, value: 1n }, ctx), { ok: true, kind: "withdraw-eth" });
});

test("refuses sending tokens to anyone but the owner", () => {
  const result = checkTx({ to: USDC, data: transfer(STRANGER, 1n) }, ctx);
  assert.equal(result.ok, false);
});

test("refuses sending ETH to anyone but the owner, and sending nothing", () => {
  assert.equal(checkTx({ to: STRANGER, value: 1n }, ctx).ok, false);
  assert.equal(checkTx({ to: OWNER, value: 0n }, ctx).ok, false);
});

test("allows an approve of USDC to the router inside the cap", () => {
  assert.deepEqual(checkTx({ to: USDC, data: approve(ROUTER, parseUnits("25", 6)) }, ctx), { ok: true, kind: "approve" });
});

test("refuses an approve over the cap, an unlimited approve, and an approve to another spender", () => {
  assert.equal(checkTx({ to: USDC, data: approve(ROUTER, parseUnits("26", 6)) }, ctx).ok, false);
  assert.equal(checkTx({ to: USDC, data: approve(ROUTER, 2n ** 256n - 1n) }, ctx).ok, false);
  assert.equal(checkTx({ to: USDC, data: approve(STRANGER, 1n) }, ctx).ok, false);
});

test("caps a token approve using the token's price", () => {
  // 25 USDC at 200 USDC per token is 0.125 tokens, 12_500_000 base units.
  assert.equal(checkTx({ to: NVDA, data: approve(ROUTER, 12_500_000n) }, ctx).ok, true);
  assert.equal(checkTx({ to: NVDA, data: approve(ROUTER, 12_500_001n) }, ctx).ok, false);
});

test("refuses a token approve when the token has no price", () => {
  const unpriced = { ...ctx, tokens: [{ ...ctx.tokens[0], priceUsdc: null }] };
  assert.equal(checkTx({ to: NVDA, data: approve(ROUTER, 1n) }, unpriced).ok, false);
});

test("allows a USDC to token swap inside the cap", () => {
  assert.deepEqual(checkTx({ to: ROUTER, data: swap() }, ctx), { ok: true, kind: "swap" });
});

test("allows a token to USDC swap inside the cap", () => {
  const data = swap({
    tokenIn: NVDA,
    tokenOut: USDC,
    amountIn: 5_000_000n, // 0.05 tokens, worth 10 USDC
    amountOutMinimum: parseUnits("9.9", 6),
  });
  assert.deepEqual(checkTx({ to: ROUTER, data }, ctx), { ok: true, kind: "swap" });
});

test("refuses a swap over the cap, on either side", () => {
  assert.equal(checkTx({ to: ROUTER, data: swap({ amountIn: parseUnits("25.01", 6) }) }, ctx).ok, false);
  const sell = swap({ tokenIn: NVDA, tokenOut: USDC, amountIn: 12_600_000n, amountOutMinimum: 0n });
  assert.equal(checkTx({ to: ROUTER, data: sell }, ctx).ok, false);
});

test("refuses a swap whose output goes anywhere but the agent wallet", () => {
  assert.equal(checkTx({ to: ROUTER, data: swap({ recipient: STRANGER }) }, ctx).ok, false);
  assert.equal(checkTx({ to: ROUTER, data: swap({ recipient: OWNER }) }, ctx).ok, false);
});

test("refuses a swap with a zero or too-low minimum output", () => {
  assert.equal(checkTx({ to: ROUTER, data: swap({ amountOutMinimum: 0n }) }, ctx).ok, false);
  assert.equal(checkTx({ to: ROUTER, data: swap({ amountOutMinimum: 4_949_999n }) }, ctx).ok, false);
});

test("refuses a swap with a past or distant deadline", () => {
  assert.equal(checkTx({ to: ROUTER, data: swap({ deadline: BigInt(NOW - 1) }) }, ctx).ok, false);
  assert.equal(checkTx({ to: ROUTER, data: swap({ deadline: BigInt(NOW + 601) }) }, ctx).ok, false);
});

test("refuses swaps that are not USDC against a watched token", () => {
  assert.equal(checkTx({ to: ROUTER, data: swap({ tokenOut: USDC }) }, ctx).ok, false);
  assert.equal(checkTx({ to: ROUTER, data: swap({ tokenIn: NVDA, tokenOut: NVDA }) }, ctx).ok, false);
  assert.equal(checkTx({ to: ROUTER, data: swap({ tokenOut: OTHER }) }, ctx).ok, false);
});

test("refuses a swap in an unknown pool", () => {
  assert.equal(checkTx({ to: ROUTER, data: swap({ tickSpacing: 100 }) }, ctx).ok, false);
});

test("refuses a swap on a token with no price", () => {
  const unpriced = { ...ctx, tokens: [{ ...ctx.tokens[0], priceUsdc: null }] };
  assert.equal(checkTx({ to: ROUTER, data: swap() }, unpriced).ok, false);
});

test("refuses swaps when no router is configured", () => {
  assert.equal(checkTx({ to: ROUTER, data: swap() }, { ...ctx, router: null }).ok, false);
});

test("refuses contracts that are not on the allowlist", () => {
  assert.equal(checkTx({ to: OTHER, data: transfer(OWNER, 1n) }, ctx).ok, false);
  assert.equal(checkTx({ to: OTHER, data: "0x" }, ctx).ok, false);
});

test("refuses unknown functions, such as transferFrom", () => {
  const data = encodeFunctionData({ abi: erc20Abi, functionName: "transferFrom", args: [OWNER, STRANGER, 1n] });
  assert.equal(checkTx({ to: USDC, data }, ctx).ok, false);
  assert.equal(checkTx({ to: USDC, data: "0xdeadbeef" }, ctx).ok, false);
});

test("refuses calldata with trailing bytes", () => {
  assert.equal(checkTx({ to: USDC, data: `${transfer(OWNER, 1n)}00` as Hex }, ctx).ok, false);
  assert.equal(checkTx({ to: ROUTER, data: `${swap()}beef` as Hex }, ctx).ok, false);
});

test("refuses ETH attached to a contract call", () => {
  assert.equal(checkTx({ to: USDC, data: transfer(OWNER, 1n), value: 1n }, ctx).ok, false);
  assert.equal(checkTx({ to: ROUTER, data: swap(), value: 1n }, ctx).ok, false);
});

test("accepts the Builder Code suffix on a swap, and only that exact suffix", () => {
  const suffix = `0x62635f74657374${"8021".repeat(8)}` as Hex;
  const withSuffix = { ...ctx, dataSuffix: suffix };
  assert.equal(checkTx({ to: ROUTER, data: `${swap()}${suffix.slice(2)}` as Hex }, withSuffix).ok, true);
  assert.equal(checkTx({ to: ROUTER, data: `${swap()}${"ab".repeat(23)}` as Hex }, withSuffix).ok, false);
  assert.equal(checkTx({ to: ROUTER, data: `${swap()}${suffix.slice(2)}` as Hex }, ctx).ok, false);
});

test("owner matching ignores address case but nothing else", () => {
  const mixed = getAddress("0xabcdefabcdefabcdefabcdefabcdefabcdefabcd");
  const mixedCtx = { ...ctx, owner: mixed };
  const lower = mixed.toLowerCase() as Address;
  assert.equal(checkTx({ to: USDC, data: transfer(lower, 1n) }, mixedCtx).ok, true);
  const lookalike = "0xabcdefabcdefabcdefabcdefabcdefabcdefabce" as Address;
  assert.equal(checkTx({ to: USDC, data: transfer(lookalike, 1n) }, mixedCtx).ok, false);
});

test("only lib/cdp.ts imports the Coinbase SDK, so every signature goes through the guard", () => {
  const needle = "@coinbase/" + "cdp-sdk";
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name === "node_modules" || name === ".next") continue;
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(ts|tsx|mjs|js)$/.test(name) && !path.endsWith(join("lib", "cdp.ts"))) {
        if (readFileSync(path, "utf8").includes(needle)) offenders.push(path);
      }
    }
  };
  for (const dir of ["lib", "app", "worker", "components"]) walk(join(process.cwd(), dir));
  assert.deepEqual(offenders, []);
});
