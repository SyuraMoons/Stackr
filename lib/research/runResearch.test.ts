import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { encodeAbiParameters, encodeEventTopics, erc20Abi, parseUnits, type Address, type Hex } from "viem";
import { base } from "viem/chains";
import type { WalletBalances } from "../balances";
import { loadConfig } from "../config.ts";
import { decisionsForWallet, fillsForWallet, insertAgentWallet, researchReportFor, tryLockWallet, unlockWallet } from "../db.ts";
import { checkTx } from "../guard.ts";
import type { MarketSnapshot } from "../market.ts";
import type { NetworkInfo } from "../network";
import { SwapRefusal, type SwapClient } from "../swap.ts";
import { runResearch, type ResearchDeps, type ThesisInput } from "./runResearch.ts";
import { eventFixture, reportFixture, type ReportOverrides } from "./testing.ts";

const OWNER: Address = "0x1111111111111111111111111111111111111111";
const WALLET: Address = "0x2222222222222222222222222222222222222222";
const USDC: Address = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const NVDA: Address = "0xb20000000000000000000078ee7ce2fE4908108C";
const TSLA: Address = "0xb2000000000000000000000000000000000000a1";
const ROUTER: Address = "0x5555555555555555555555555555555555555555";
const POOL: Address = "0x6666666666666666666666666666666666666666";

const path = join(mkdtempSync(join(tmpdir(), "stackr-research-")), "test.sqlite");
const config = loadConfig({ NODE_ENV: "test", DATABASE_PATH: path, WATCHLIST: "NVDAc,TSLAc", RESEARCH_SYMBOLS: "NVDAc", MAX_TRADE_USD: "25" });
const info: NetworkInfo = {
  id: "base",
  chain: base,
  rpcUrl: "",
  usdc: USDC,
  tokens: [
    { symbol: "NVDAc", address: NVDA, decimals: 8 },
    { symbol: "TSLAc", address: TSLA, decimals: 8 },
  ],
  router: ROUTER,
};

function snapshot(symbol = "NVDAc", over: Partial<MarketSnapshot> = {}): MarketSnapshot {
  return {
    symbol,
    published: 100,
    fresh: true,
    contractAddress: symbol === "NVDAc" ? NVDA : TSLA,
    multiplier: 1,
    pausedFeatures: [],
    pool: 100,
    poolAddress: POOL,
    roundTripBps: 40,
    thresholdBps: 100,
    reasonPrefix: "",
    poolMiss: null,
    ...over,
  };
}

function balances(usdc: bigint, token: bigint, eth = 10n ** 16n): WalletBalances {
  return {
    eth: { raw: eth.toString(), ui: "" },
    usdc: { raw: usdc.toString(), ui: "" },
    tokens: [
      { symbol: "NVDAc", address: NVDA, raw: token.toString(), ui: "", shares: null },
      { symbol: "TSLAc", address: TSLA, raw: "0", ui: "", shares: null },
    ],
  };
}

const transferLog = (token: Address, from: Address, to: Address, value: bigint) => ({
  address: token,
  topics: encodeEventTopics({ abi: erc20Abi, eventName: "Transfer", args: { from, to } }),
  data: encodeAbiParameters([{ type: "uint256" }], [value]),
});

let counter = 0;
function newWallet() {
  counter += 1;
  const owner = `0x${counter.toString(16).padStart(40, "c")}`;
  const address = `0x${counter.toString(16).padStart(40, "d")}` as Address;
  return insertAgentWallet(path, { owner, agent: "research", address, cdpName: `sx-research-${counter}`, network: "base" });
}

type Setup = {
  usdc?: bigint;
  token?: bigint;
  eth?: bigint;
  report?: ReportOverrides;
  reportError?: boolean;
  onSend?: () => void;
  thesis?: (input: ThesisInput) => Promise<string>;
};

function deps(setup: Setup): ResearchDeps & { reportCalls: string[] } {
  const reportCalls: string[] = [];
  const client = {
    readContract: async ({ functionName }: { functionName: string }) => (functionName === "isAuthorized" ? true : parseUnits("25", 6)),
    call: async () => ({ data: "0x" }),
    waitForTransactionReceipt: async () => ({
      status: "success",
      gasUsed: 100_000n,
      effectiveGasPrice: 1_000n,
      logs: [transferLog(USDC, WALLET, OWNER, parseUnits("25", 6)), transferLog(NVDA, OWNER, WALLET, 25_000_000n)],
    }),
  } as unknown as SwapClient;
  return {
    config,
    info,
    client,
    balances: async () => balances(setup.usdc ?? parseUnits("100", 6), setup.token ?? 0n, setup.eth),
    send: async (_wallet, tx, context) => {
      const verdict = checkTx(tx, context);
      if (!verdict.ok) throw new SwapRefusal(`Guard refused: ${verdict.reason}`);
      setup.onSend?.();
      return `0x${"cd".repeat(32)}` as Hex;
    },
    report: async (symbol) => {
      reportCalls.push(symbol);
      if (setup.reportError) throw new Error("SEC returned 503");
      return reportFixture({ events: [eventFixture()], ...setup.report });
    },
    thesis: setup.thesis ?? null,
    reportCalls,
  };
}

test("a wallet with nothing in it is skipped and writes no rows", async () => {
  const wallet = newWallet();
  const report = await runResearch(wallet, [snapshot()], deps({ usdc: 0n }));
  assert.equal(report.status, "unfunded");
  assert.equal(decisionsForWallet(path, wallet.address, 10).length, 0);
});

test("a passing report buys: the decision and its scores exist before the swap, then the fill and the note land", async () => {
  const wallet = { ...newWallet(), address: WALLET };
  let rowsAtSend = -1;
  let hashAtSend: string | null | undefined;
  let reportAtSend = false;
  const result = await runResearch(
    wallet,
    [snapshot()],
    deps({
      onSend: () => {
        const rows = decisionsForWallet(path, WALLET, 10);
        rowsAtSend = rows.length;
        hashAtSend = rows[0]?.txHash;
        reportAtSend = researchReportFor(path, rows[0].id) !== null;
      },
      thesis: async () => "Fundamentals and trend both pass.",
    }),
  );
  assert.equal(result.status, "done");
  assert.equal(rowsAtSend, 1);
  assert.equal(hashAtSend, null, "no hash yet when the swap was sent");
  assert.equal(reportAtSend, true, "the scores were already stored");
  const row = decisionsForWallet(path, WALLET, 10)[0];
  assert.equal(row.kind, "buy");
  assert.equal(row.txHash, `0x${"cd".repeat(32)}`);
  assert.equal(fillsForWallet(path, wallet.id).length, 1);
  const stored = researchReportFor(path, row.id);
  assert.equal(stored?.proposed, "buy");
  assert.equal(stored?.thesis, "Fundamentals and trend both pass.");
  assert.ok(stored && stored.ids >= 65);
});

test("a failed gate waits, sends nothing, keeps the scores, and spends no model call on a note", async () => {
  const wallet = newWallet();
  let sends = 0;
  let thesisCalls = 0;
  await runResearch(
    wallet,
    [snapshot()],
    deps({
      report: { fundamentals: { revenueGrowth: -0.1 } },
      onSend: () => (sends += 1),
      thesis: async () => {
        thesisCalls += 1;
        return "n/a";
      },
    }),
  );
  assert.equal(sends, 0);
  assert.equal(thesisCalls, 0);
  const row = decisionsForWallet(path, wallet.address, 10)[0];
  assert.equal(row.kind, "wait");
  assert.equal(row.txHash, null);
  assert.match(row.reason, /Revenue growth above 0/);
  assert.equal(researchReportFor(path, row.id)?.proposed, "wait");
});

test("a premium over 2% waits, keeps the buy as the proposal, and gets a note", async () => {
  const wallet = newWallet();
  let sends = 0;
  await runResearch(wallet, [snapshot("NVDAc", { pool: 105 })], deps({ onSend: () => (sends += 1), thesis: async () => "Blocked on price." }));
  assert.equal(sends, 0);
  const row = decisionsForWallet(path, wallet.address, 10)[0];
  assert.equal(row.kind, "wait");
  assert.match(row.reason, /excessive premium/);
  const stored = researchReportFor(path, row.id);
  assert.equal(stored?.proposed, "buy");
  assert.equal(stored?.thesis, "Blocked on price.");
});

test("when the research data cannot be had, it waits with the reason and stores no scores", async () => {
  const wallet = newWallet();
  let sends = 0;
  await runResearch(wallet, [snapshot()], deps({ reportError: true, onSend: () => (sends += 1) }));
  assert.equal(sends, 0);
  const row = decisionsForWallet(path, wallet.address, 10)[0];
  assert.equal(row.kind, "wait");
  assert.match(row.reason, /Research data unavailable: SEC returned 503/);
  assert.equal(researchReportFor(path, row.id), null);
});

test("only the research symbols are scored", async () => {
  const wallet = newWallet();
  const d = deps({});
  await runResearch(wallet, [snapshot("NVDAc"), snapshot("TSLAc")], d);
  assert.deepEqual(d.reportCalls, ["NVDAc"]);
  assert.equal(decisionsForWallet(path, wallet.address, 10).length, 1);
});

test("a held position sells when the close falls back under SMA20", async () => {
  const wallet = { ...newWallet(), address: WALLET };
  await runResearch(
    wallet,
    [snapshot()],
    deps({ token: 100_000_000n, report: { technicals: { close: 100, sma20: 105 } } }),
  );
  const row = decisionsForWallet(path, WALLET, 10)[0];
  assert.equal(row.kind, "sell");
  assert.ok(row.txHash);
});

test("no ETH for gas settles a buy as a refusal and sends nothing", async () => {
  const wallet = newWallet();
  let sends = 0;
  await runResearch(wallet, [snapshot()], deps({ eth: 0n, onSend: () => (sends += 1) }));
  assert.equal(sends, 0);
  const row = decisionsForWallet(path, wallet.address, 10)[0];
  assert.equal(row.kind, "refuse");
  assert.match(row.reason, /gas/);
});

test("a thesis that fails does not undo the decision", async () => {
  const wallet = { ...newWallet(), address: WALLET };
  await runResearch(
    wallet,
    [snapshot()],
    deps({
      thesis: async () => {
        throw new Error("model down");
      },
    }),
  );
  const row = decisionsForWallet(path, WALLET, 10)[0];
  assert.equal(row.kind, "buy");
  assert.equal(researchReportFor(path, row.id)?.thesis, null);
});

test("a held lock turns the run away", async () => {
  const wallet = newWallet();
  assert.equal(tryLockWallet(path, wallet.id, "other", 60_000), true);
  assert.equal((await runResearch(wallet, [snapshot()], deps({}))).status, "busy");
  unlockWallet(path, wallet.id, "other");
});

test("past a wallet's daily allowance of notes the decision still lands, without a model call", async () => {
  const wallet = { ...newWallet(), address: WALLET };
  let thesisCalls = 0;
  const capped = {
    ...deps({
      thesis: async () => {
        thesisCalls += 1;
        return "A note.";
      },
    }),
    config: { ...config, llmDailyPerWallet: 1 },
  };
  await runResearch(wallet, [snapshot()], capped);
  await runResearch(wallet, [snapshot()], capped);
  assert.equal(thesisCalls, 1);
  const [second, first] = decisionsForWallet(path, WALLET, 10).filter((row) => researchReportFor(path, row.id)?.proposed !== "wait");
  assert.equal(researchReportFor(path, first.id)?.thesis, "A note.");
  assert.equal(researchReportFor(path, second.id)?.thesis, null);
});
