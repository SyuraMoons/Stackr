import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { encodeAbiParameters, encodeEventTopics, erc20Abi, parseUnits, type Address, type Hex } from "viem";
import { base } from "viem/chains";
import type { WalletBalances } from "./balances";
import { loadConfig } from "./config.ts";
import { decisionsForWallet, fillsForWallet, insertAgentWallet, insertFill, tryLockWallet, unlockWallet } from "./db.ts";
import { checkTx } from "./guard.ts";
import type { MarketSnapshot } from "./market.ts";
import type { NetworkInfo } from "./network";
import { runAgent, type RunDeps } from "./runAgent.ts";
import { SwapRefusal, type SwapClient } from "./swap.ts";

const OWNER: Address = "0x1111111111111111111111111111111111111111";
const WALLET: Address = "0x2222222222222222222222222222222222222222";
const USDC: Address = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const NVDA: Address = "0xb20000000000000000000078ee7ce2fE4908108C";
const ROUTER: Address = "0x5555555555555555555555555555555555555555";
const POOL: Address = "0x6666666666666666666666666666666666666666";

const path = join(mkdtempSync(join(tmpdir(), "stackr-run-")), "test.sqlite");
const config = loadConfig({ NODE_ENV: "test", DATABASE_PATH: path, WATCHLIST: "NVDAc", MAX_TRADE_USD: "25" });
const info: NetworkInfo = {
  id: "base",
  chain: base,
  rpcUrl: "",
  usdc: USDC,
  tokens: [{ symbol: "NVDAc", address: NVDA, decimals: 8 }],
  router: ROUTER,
};

function snapshot(over: Partial<MarketSnapshot> = {}): MarketSnapshot {
  return {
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
  };
}

function balances(usdc: bigint, token: bigint, eth = 10n ** 16n): WalletBalances {
  return {
    eth: { raw: eth.toString(), ui: "" },
    usdc: { raw: usdc.toString(), ui: "" },
    tokens: [{ symbol: "NVDAc", address: NVDA, raw: token.toString(), ui: "", shares: null }],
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
  const owner = `0x${counter.toString(16).padStart(40, "a")}`;
  const address = `0x${counter.toString(16).padStart(40, "b")}` as Address;
  return insertAgentWallet(path, { owner, agent: "gap", address, cdpName: `sx-gap-${counter}`, network: "base" });
}

function deps(over: { state: { usdc: bigint; token: bigint; eth?: bigint }; status?: "success" | "reverted"; sentLog?: string[]; onSend?: () => void }): RunDeps {
  const client = {
    readContract: async ({ functionName }: { functionName: string }) => (functionName === "isAuthorized" ? true : parseUnits("25", 6)),
    call: async () => ({ data: "0x" }),
    waitForTransactionReceipt: async () => ({
      status: over.status ?? "success",
      gasUsed: 100_000n,
      effectiveGasPrice: 1_000n,
      logs: [transferLog(USDC, WALLET, OWNER, parseUnits("25", 6)), transferLog(NVDA, OWNER, WALLET, 25_510_204n)],
    }),
  } as unknown as SwapClient;
  return {
    config,
    info,
    client,
    balances: async () => balances(over.state.usdc, over.state.token, over.state.eth),
    send: async (wallet, tx, context) => {
      const verdict = checkTx(tx, context);
      if (!verdict.ok) throw new SwapRefusal(`Guard refused: ${verdict.reason}`);
      over.onSend?.();
      return `0x${"ab".repeat(32)}` as Hex;
    },
  };
}

test("a wallet with nothing in it is skipped and writes no rows", async () => {
  const wallet = newWallet();
  const report = await runAgent(wallet, [snapshot()], deps({ state: { usdc: 0n, token: 0n } }));
  assert.equal(report.status, "unfunded");
  assert.equal(decisionsForWallet(path, wallet.address, 10).length, 0);
});

test("the decision row exists before the swap is sent, then carries the hash and a fill", async () => {
  const wallet = newWallet();
  let rowsAtSend = -1;
  let hashAtSend: string | null | undefined;
  const report = await runAgent(
    { ...wallet, address: WALLET },
    [snapshot()],
    deps({
      state: { usdc: parseUnits("100", 6), token: 0n },
      onSend: () => {
        const rows = decisionsForWallet(path, WALLET, 10);
        rowsAtSend = rows.length;
        hashAtSend = rows[0]?.txHash;
      },
    }),
  );
  assert.equal(report.status, "done");
  assert.equal(rowsAtSend, 1, "a decision was already written when send ran");
  assert.equal(hashAtSend, null, "and it had no hash yet");
  const rows = decisionsForWallet(path, WALLET, 10);
  assert.equal(rows[0].kind, "buy");
  assert.equal(rows[0].txHash, `0x${"ab".repeat(32)}`);
  const fills = fillsForWallet(path, wallet.id);
  assert.equal(fills.length, 1);
  assert.equal(fills[0].side, "buy");
  assert.equal(fills[0].usdcAmount, parseUnits("25", 6));
});

test("an onchain revert keeps the hash but records no fill and no buy", async () => {
  const wallet = newWallet();
  const report = await runAgent(wallet, [snapshot()], deps({ state: { usdc: parseUnits("100", 6), token: 0n }, status: "reverted" }));
  assert.equal(report.status, "done");
  const rows = decisionsForWallet(path, wallet.address, 10);
  assert.equal(rows[0].kind, "refuse");
  assert.ok(rows[0].txHash);
  assert.match(rows[0].reason, /reverted/);
  assert.equal(fillsForWallet(path, wallet.id).length, 0);
});

test("a gap that stays open stops buying at the position limit, even after the price falls", async () => {
  const wallet = newWallet();
  // Four earlier buys of 25 USDC each: 100 USDC in, the default limit.
  for (let i = 0; i < 4; i += 1) {
    insertFill(path, {
      walletId: wallet.id,
      decisionId: null,
      side: "buy",
      symbol: "NVDAc",
      tokenAddress: NVDA,
      usdcAmount: parseUnits("25", 6),
      tokenAmount: 25_510_204n,
      gasCostWei: null,
      txHash: `0x${wallet.id.toString(16).padStart(8, "0")}${i.toString().padStart(56, "0")}`,
      recordedAt: new Date().toISOString(),
    });
  }
  let sends = 0;
  // The pool fell to 70, so the tokens are worth about 71 USDC. The limit still counts what was paid.
  const report = await runAgent(
    wallet,
    [snapshot({ pool: 70 })],
    deps({ state: { usdc: parseUnits("500", 6), token: 4n * 25_510_204n }, onSend: () => (sends += 1) }),
  );
  assert.equal(report.status, "done");
  assert.equal(sends, 0);
  const row = decisionsForWallet(path, wallet.address, 10)[0];
  assert.equal(row.kind, "refuse");
  assert.match(row.reason, /position limit/);
});

test("a sell with no tokens held is refused and nothing is sent", async () => {
  const wallet = newWallet();
  let sends = 0;
  const report = await runAgent(
    wallet,
    [snapshot({ pool: 102 })],
    deps({ state: { usdc: parseUnits("100", 6), token: 0n }, onSend: () => (sends += 1) }),
  );
  assert.equal(report.status, "done");
  assert.equal(sends, 0);
  assert.equal(decisionsForWallet(path, wallet.address, 10)[0].kind, "refuse");
});

test("no ETH for gas settles the decision as a refusal and sends nothing", async () => {
  const wallet = newWallet();
  let sends = 0;
  await runAgent(wallet, [snapshot()], deps({ state: { usdc: parseUnits("100", 6), token: 0n, eth: 0n }, onSend: () => (sends += 1) }));
  assert.equal(sends, 0);
  const row = decisionsForWallet(path, wallet.address, 10)[0];
  assert.equal(row.kind, "refuse");
  assert.match(row.reason, /gas/);
});

test("a paused token is refused with its reason", async () => {
  const wallet = newWallet();
  await runAgent(wallet, [snapshot({ pausedFeatures: ["transfer"] })], deps({ state: { usdc: parseUnits("100", 6), token: 0n } }));
  const row = decisionsForWallet(path, wallet.address, 10)[0];
  assert.equal(row.kind, "refuse");
  assert.match(row.reason, /paused/);
});

test("a held lock turns the run away, and the lock is released afterwards", async () => {
  const wallet = newWallet();
  assert.equal(tryLockWallet(path, wallet.id, "other-process", 60_000), true);
  const busy = await runAgent(wallet, [snapshot()], deps({ state: { usdc: parseUnits("100", 6), token: 0n } }));
  assert.equal(busy.status, "busy");
  unlockWallet(path, wallet.id, "other-process");
  const ran = await runAgent(wallet, [snapshot()], deps({ state: { usdc: 0n, token: 0n } }));
  assert.equal(ran.status, "unfunded");
  assert.equal(tryLockWallet(path, wallet.id, "again", 60_000), true, "lock was released after the run");
});

test("an expired lock can be taken over, a live one cannot", () => {
  const wallet = newWallet();
  assert.equal(tryLockWallet(path, wallet.id, "a", 1_000, 1_000), true);
  assert.equal(tryLockWallet(path, wallet.id, "b", 1_000, 1_500), false);
  assert.equal(tryLockWallet(path, wallet.id, "b", 1_000, 2_000), true);
  unlockWallet(path, wallet.id, "a");
  assert.equal(tryLockWallet(path, wallet.id, "c", 1_000, 2_500), false, "a's unlock does not release b's lock");
});
