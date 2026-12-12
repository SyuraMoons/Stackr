import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { encodeAbiParameters, encodeEventTopics, erc20Abi, parseUnits, type Address, type Hex } from "viem";
import { base } from "viem/chains";
import { CASH_OUT_MAX_DISCOUNT_BPS, discountBps, nextChunk, sellOnce, swapsFor, type CashOutDeps } from "./cashOut.ts";
import { loadConfig } from "./config.ts";
import { decisionsForWallet, fillsForWallet, insertAgentWallet } from "./db.ts";
import { checkTx, type GuardTx } from "./guard.ts";
import { guardContextFor } from "./guardContext.ts";
import type { MarketSnapshot } from "./market.ts";
import type { NetworkInfo } from "./network";
import { SwapRefusal, type SwapClient } from "./swap.ts";

const USDC: Address = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const NVDA: Address = "0xb20000000000000000000078ee7ce2fE4908108C";
const ROUTER: Address = "0x5555555555555555555555555555555555555555";
const POOL: Address = "0x6666666666666666666666666666666666666666";

const path = join(mkdtempSync(join(tmpdir(), "stackr-cashout-")), "test.sqlite");
const config = loadConfig({ NODE_ENV: "test", DATABASE_PATH: path, WATCHLIST: "NVDAc", MAX_TRADE_USD: "25" });
const token = { symbol: "NVDAc", address: NVDA, decimals: 8 };
const info: NetworkInfo = { id: "base", chain: base, rpcUrl: "", usdc: USDC, tokens: [token], router: ROUTER };

const snapshot = (over: Partial<MarketSnapshot> = {}): MarketSnapshot => ({
  symbol: "NVDAc",
  published: 100,
  fresh: true,
  contractAddress: NVDA,
  multiplier: 1,
  pausedFeatures: [],
  pool: 98,
  poolAddress: POOL,
  roundTripBps: 40,
  thresholdBps: 100,
  reasonPrefix: "",
  poolMiss: null,
  ...over,
});

const transferLog = (tokenAddress: Address, from: Address, to: Address, value: bigint) => ({
  address: tokenAddress,
  topics: encodeEventTopics({ abi: erc20Abi, eventName: "Transfer", args: { from, to } }),
  data: encodeAbiParameters([{ type: "uint256" }], [value]),
});

let counter = 0;
function newWallet() {
  counter += 1;
  const owner = `0x${counter.toString(16).padStart(40, "a")}`;
  const address = `0x${counter.toString(16).padStart(40, "b")}` as Address;
  return insertAgentWallet(path, { owner, agent: "research", address, cdpName: `sx-r-${counter}`, network: "base" });
}

function fake(wallet: Address, options: { status?: "success" | "reverted"; callFails?: boolean; sold?: bigint; got?: bigint } = {}) {
  const sent: GuardTx[] = [];
  const client = {
    readContract: async ({ functionName }: { functionName: string }) => (functionName === "isAuthorized" ? true : parseUnits("1000", 8)),
    call: async () => {
      if (options.callFails) throw new Error("execution reverted");
      return { data: "0x" };
    },
    waitForTransactionReceipt: async () => ({
      status: options.status ?? "success",
      gasUsed: 150_000n,
      effectiveGasPrice: 1_000_000n,
      logs: [transferLog(NVDA, wallet, POOL, options.sold ?? 0n), transferLog(USDC, POOL, wallet, options.got ?? 0n)],
    }),
  } as unknown as SwapClient;
  const deps: CashOutDeps = {
    config,
    info,
    client,
    // Runs the real guard, as sendGuarded does.
    send: async (tx, context) => {
      const verdict = checkTx(tx, context);
      if (!verdict.ok) throw new SwapRefusal(`Guard refused: ${verdict.reason}`);
      sent.push(tx);
      return `0x${String(sent.length).padStart(64, "0")}` as Hex;
    },
  };
  return { deps, sent };
}

test("a discount is how far the pool sits below the published value", () => {
  assert.equal(discountBps(97, 100), 300);
  assert.equal(discountBps(100, 100), 0);
  assert.equal(discountBps(102, 100), -200);
  assert.equal(discountBps(98, null), null);
  assert.equal(discountBps(98, 0), null);
});

test("a swap's size is the holding, or the guard's cap when the holding is bigger", () => {
  const guard = guardContextFor({ info, config, owner: "0x" + "1".repeat(40), agentWallet: "0x" + "2".repeat(40), prices: { NVDAc: 100 }, pools: { NVDAc: POOL } });
  // $25 at $100 a token is 0.25 tokens.
  assert.equal(nextChunk(parseUnits("1", 8), NVDA, guard), parseUnits("0.25", 8));
  assert.equal(nextChunk(parseUnits("0.1", 8), NVDA, guard), parseUnits("0.1", 8));
  const unpriced = guardContextFor({ info, config, owner: "0x" + "1".repeat(40), agentWallet: "0x" + "2".repeat(40) });
  assert.equal(nextChunk(parseUnits("1", 8), NVDA, unpriced), null);
});

test("swaps needed rounds up, and is zero with nothing to sell", () => {
  assert.equal(swapsFor(60, 25), 3);
  assert.equal(swapsFor(25, 25), 1);
  assert.equal(swapsFor(0, 25), 0);
});

test("a sale writes a sell decision and a fill, and says what is left", async () => {
  const wallet = newWallet();
  const address = wallet.address as Address;
  // 0.5 tokens held at $98; one swap moves 25/98 of a token.
  const sold = parseUnits("0.2551", 8);
  const { deps, sent } = fake(address, { sold, got: parseUnits("25", 6) });
  const held = parseUnits("0.5", 8);
  const result = await sellOnce({ wallet, token, snapshot: snapshot(), held, deps });
  assert.equal(result.status, "sold");
  if (result.status !== "sold") return;
  assert.equal(result.remaining, held - sold);
  assert.ok(sent.length >= 1);
  const fills = fillsForWallet(path, wallet.id);
  assert.equal(fills.length, 1);
  assert.equal(fills[0].side, "sell");
  assert.equal(fills[0].usdcAmount, parseUnits("25", 6));
  const decision = decisionsForWallet(path, address, 5)[0];
  assert.equal(decision.kind, "sell");
  assert.match(decision.reason, /Owner withdrew in USDC/);
  assert.match(decision.reason, /Filled/);
});

test("a pool far below the published value refuses and writes nothing", async () => {
  const wallet = newWallet();
  const { deps, sent } = fake(wallet.address as Address);
  const result = await sellOnce({ wallet, token, snapshot: snapshot({ pool: 90 }), held: parseUnits("0.5", 8), deps });
  assert.equal(result.status, "refused");
  if (result.status === "refused") assert.match(result.reason, /10\.0% less than the published value/);
  assert.equal(sent.length, 0);
  assert.equal(fillsForWallet(path, wallet.id).length, 0);
  assert.equal(decisionsForWallet(path, wallet.address, 5).length, 0);
  assert.ok(CASH_OUT_MAX_DISCOUNT_BPS > 0);
});

test("with no fresh published value it still sells at the pool price, and says so", async () => {
  const wallet = newWallet();
  const address = wallet.address as Address;
  const { deps } = fake(address, { sold: parseUnits("0.2551", 8), got: parseUnits("25", 6) });
  const result = await sellOnce({ wallet, token, snapshot: snapshot({ published: null, fresh: false }), held: parseUnits("0.5", 8), deps });
  assert.equal(result.status, "sold");
  assert.match(decisionsForWallet(path, address, 5)[0].reason, /no fresh published value/);
});

test("a swap that would revert is refused, settled as a refusal, and records no fill", async () => {
  const wallet = newWallet();
  const { deps } = fake(wallet.address as Address, { callFails: true });
  const result = await sellOnce({ wallet, token, snapshot: snapshot(), held: parseUnits("0.5", 8), deps });
  assert.equal(result.status, "refused");
  assert.equal(fillsForWallet(path, wallet.id).length, 0);
  assert.equal(decisionsForWallet(path, wallet.address, 5)[0].kind, "refuse");
});

test("a reverted receipt records no fill", async () => {
  const wallet = newWallet();
  const { deps } = fake(wallet.address as Address, { status: "reverted" });
  const result = await sellOnce({ wallet, token, snapshot: snapshot(), held: parseUnits("0.5", 8), deps });
  assert.equal(result.status, "reverted");
  assert.equal(fillsForWallet(path, wallet.id).length, 0);
});

test("a paused token and an empty wallet are refused before anything is sent", async () => {
  const wallet = newWallet();
  const { deps, sent } = fake(wallet.address as Address);
  const paused = await sellOnce({ wallet, token, snapshot: snapshot({ pausedFeatures: ["transfer"] }), held: parseUnits("0.5", 8), deps });
  assert.equal(paused.status, "refused");
  const empty = await sellOnce({ wallet, token, snapshot: snapshot(), held: 0n, deps });
  assert.equal(empty.status, "refused");
  assert.equal(sent.length, 0);
});
