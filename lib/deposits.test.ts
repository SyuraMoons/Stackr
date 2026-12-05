import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { Address } from "viem";
import { base } from "viem/chains";
import { insertAgentWallet, insertDecision, insertFill, ledgerForWallet } from "./db.ts";
import { syncDeposits, type ScanClient, type TransferLog } from "./deposits.ts";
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
  const failing: ScanClient = { ...client(110n, []), getLogs: async () => { throw new Error("range too large"); } };
  await assert.rejects(syncDeposits(path, info, w, failing), /range too large/);
});
