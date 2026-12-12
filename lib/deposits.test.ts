import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { Address } from "viem";
import { base } from "viem/chains";
import { insertAgentWallet, insertDecision, insertFill, ledgerForWallet } from "./db.ts";
import { smallerChunk, syncDeposits, type ScanClient, type TransferLog } from "./deposits.ts";
import type { NetworkInfo } from "./network";

const USDC: Address = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const path = join(mkdtempSync(join(tmpdir(), "stackr-deposits-")), "test.sqlite");
const info: NetworkInfo = { id: "base", chain: base, rpcUrl: "", usdc: USDC, tokens: [], router: null };

let n = 0;
const wallet = (over: { scannedBlock?: number | null; createdAt?: string } = {}) => {
  n += 1;
  return insertAgentWallet(path, {
    owner: `0x${n.toString(16).padStart(40, "e")}`,
    agent: "gap",
    address: `0x${n.toString(16).padStart(40, "f")}`,
    cdpName: `sx-${n}`,
    network: "base",
    createdAt: over.createdAt,
    scannedBlock: over.scannedBlock ?? null,
  });
};

const log = (hash: string, block: bigint, value: bigint): TransferLog => ({ transactionHash: `0x${hash.repeat(64).slice(0, 64)}`, blockNumber: block, args: { value } });

function client(head: bigint, logs: TransferLog[], calls: { from: bigint; to: bigint }[] = []): ScanClient {
  return {
    getBlockNumber: async () => head,
    getLogs: async ({ fromBlock, toBlock }) => {
      calls.push({ from: fromBlock, to: toBlock });
      return logs.filter((entry) => entry.blockNumber >= fromBlock && entry.blockNumber <= toBlock);
    },
    getBlock: async ({ blockNumber }) => ({ timestamp: 1_780_000_000n + blockNumber }),
  };
}

test("a USDC transfer in becomes a deposit with the block's time", async () => {
  const w = wallet({ scannedBlock: 99 });
  const result = await syncDeposits(path, info, w, client(110n, [log("a", 105n, 25_000_000n)]));
  assert.equal(result.recorded, 1);
  const [entry] = ledgerForWallet(path, w.id);
  assert.equal(entry.kind, "deposit");
  assert.equal(entry.amount, 25_000_000n);
  assert.equal(entry.token, null);
  assert.equal(entry.recordedAt, new Date((1_780_000_000 + 105) * 1000).toISOString());
});

test("scanning again records nothing new and the cursor only moves forward", async () => {
  const w = wallet({ scannedBlock: 99 });
  const logs = [log("b", 105n, 5_000_000n)];
  await syncDeposits(path, info, w, client(110n, logs));
  const again = await syncDeposits(path, info, { ...w, scannedBlock: 110 }, client(110n, logs));
  assert.equal(again.recorded, 0);
  assert.equal(ledgerForWallet(path, w.id).length, 1);
});

test("swap proceeds are not deposits: a confirmed fill's hash and an unconfirmed sent swap's hash are both skipped", async () => {
  const w = wallet({ scannedBlock: 99 });
  const fillHash = `0x${"c".repeat(64)}`;
  const sentHash = `0x${"d".repeat(64)}`;
  insertFill(path, { walletId: w.id, decisionId: null, side: "sell", symbol: "NVDAc", tokenAddress: "0xb2", usdcAmount: 1n, tokenAmount: 1n, gasCostWei: null, txHash: fillHash, recordedAt: "2026-05-01T00:00:00Z" });
  insertDecision(path, { recordedAt: "2026-05-01T00:00:00Z", symbol: "NVDAc", published: 1, pool: 1, gapBps: 0, kind: "sell", reason: "r", txHash: sentHash, owner: w.owner, agentWallet: w.address });
  const result = await syncDeposits(path, info, w, client(110n, [log("c", 101n, 7_000_000n), log("d", 102n, 8_000_000n), log("e", 103n, 9_000_000n)]));
  assert.equal(result.recorded, 1);
  assert.equal(ledgerForWallet(path, w.id)[0].amount, 9_000_000n);
});

test("a long gap is scanned in chunks, a bounded number per call, and the next call continues", async () => {
  const w = wallet({ scannedBlock: 0 });
  const calls: { from: bigint; to: bigint }[] = [];
  const head = 5_000n * 25n; // 25 chunks, more than one call may scan
  const result = await syncDeposits(path, info, w, client(head, [log("f", 119_999n, 1_000_000n)], calls));
  assert.equal(calls.length, 20);
  assert.equal(result.caughtUp, false);
  assert.equal(calls[0].from, 1n);
  assert.equal(calls[1].from, calls[0].to + 1n, "chunks are contiguous");
  const stored = ledgerForWallet(path, w.id).length;
  assert.equal(stored, 0, "the deposit sits beyond the first 20 chunks");
});

test("a wallet with no cursor starts from an estimate near its creation, not from block zero", async () => {
  const createdAt = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
  const w = wallet({ createdAt });
  const calls: { from: bigint; to: bigint }[] = [];
  await syncDeposits(path, info, w, client(40_000_000n, [], calls));
  assert.ok(calls[0].from > 39_000_000n, `started at ${calls[0].from}`);
});

test("an RPC failure surfaces and does not advance the cursor past unscanned blocks", async () => {
  const w = wallet({ scannedBlock: 99 });
  const failing: ScanClient = { ...client(110n, []), getLogs: async () => { throw new Error("fetch failed"); } };
  await assert.rejects(syncDeposits(path, info, w, failing), /fetch failed/);
});

/** A client whose RPC refuses spans over `limit` blocks the way sepolia.base.org does. */
function limited(head: bigint, limit: bigint, logs: TransferLog[], calls: { from: bigint; to: bigint }[]): ScanClient {
  const inner = client(head, logs, calls);
  return {
    ...inner,
    getLogs: async (args) => {
      if (args.toBlock - args.fromBlock + 1n > limit) {
        throw Object.assign(new Error("RPC Request failed."), { details: `eth_getLogs is limited to a ${limit} range` });
      }
      return inner.getLogs(args);
    },
  };
}

test("an RPC that allows only a narrow span is scanned in spans it accepts, and no block is skipped", async () => {
  const w = wallet({ scannedBlock: 999 });
  const calls: { from: bigint; to: bigint }[] = [];
  const scan = { ...info, rpcUrl: "https://narrow.example" };
  const result = await syncDeposits(path, scan, w, limited(1_900n, 200n, [log("71", 1_850n, 3_000_000n)], calls));
  assert.equal(result.caughtUp, true);
  assert.equal(result.recorded, 1);
  const accepted = calls.filter((call) => call.to - call.from + 1n <= 200n);
  assert.equal(accepted[0].from, 1_000n, "the refused span is asked again from the same block");
  for (let i = 1; i < accepted.length; i += 1) assert.equal(accepted[i].from, accepted[i - 1].to + 1n, "contiguous");
  assert.equal(accepted.at(-1)!.to, 1_900n);
});

test("the span an RPC accepted is remembered, so the next scan does not ask too wide again", async () => {
  const scan = { ...info, rpcUrl: "https://narrow-2.example" };
  await syncDeposits(path, scan, wallet({ scannedBlock: 0 }), limited(500n, 200n, [], []));
  const calls: { from: bigint; to: bigint }[] = [];
  await syncDeposits(path, scan, wallet({ scannedBlock: 0 }), limited(500n, 200n, [], calls));
  assert.ok(calls.every((call) => call.to - call.from + 1n <= 200n), JSON.stringify(calls.map((c) => String(c.to - c.from + 1n))));
});

test("a rate limit or other failure is surfaced at once, not retried with smaller spans", () => {
  assert.equal(smallerChunk(Object.assign(new Error("RPC Request failed."), { details: "request limit reached" }), 5_000n), null);
  assert.equal(smallerChunk(new Error("fetch failed"), 5_000n), null);
  assert.equal(smallerChunk(new Error("Too Many Requests"), 5_000n), null);
  assert.equal(smallerChunk(new Error("block range is too wide"), 5_000n), 2_500n);
  assert.equal(smallerChunk(new Error("eth_getLogs is limited to a 10,000 range"), 50_000n), 10_000n);
  assert.equal(smallerChunk(new Error("block range is too wide"), 50n), null, "never below the floor");
});

const NVDA: Address = "0xb20000000000000000000078ee7ce2fe4908108c";
const withToken: NetworkInfo = { ...info, tokens: [{ symbol: "NVDAc", address: NVDA, decimals: 8 }] };
const tokenLog = (hash: string, block: bigint, value: bigint): TransferLog => ({ ...log(hash, block, value), address: NVDA });

test("a stock token sent in is a deposit of that token, and a repeat scan adds nothing", async () => {
  const w = wallet({ scannedBlock: 99 });
  const logs = [log("7", 101n, 4_000_000n), tokenLog("8", 102n, 250_000_000n)];
  const first = await syncDeposits(path, withToken, w, client(110n, logs));
  assert.equal(first.recorded, 2);
  await syncDeposits(path, withToken, { ...w, scannedBlock: 99 }, client(110n, logs));
  const rows = ledgerForWallet(path, w.id);
  assert.equal(rows.length, 2);
  assert.equal(rows.filter((row) => row.token === null).length, 1);
  assert.equal(rows.filter((row) => row.token === NVDA.toLowerCase()).length, 1);
});

test("stock that arrived through the wallet's own swap is not a deposit", async () => {
  const w = wallet({ scannedBlock: 99 });
  const trade = tokenLog("9", 103n, 100_000_000n);
  insertFill(path, { walletId: w.id, decisionId: null, side: "buy", symbol: "NVDAc", tokenAddress: NVDA, gasCostWei: null, usdcAmount: 1n, tokenAmount: 100_000_000n, txHash: trade.transactionHash, recordedAt: "2026-05-01T00:00:00Z" });
  const result = await syncDeposits(path, withToken, w, client(110n, [trade]));
  assert.equal(result.recorded, 0);
});
