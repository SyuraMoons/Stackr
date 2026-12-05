import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import test from "node:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  agentWalletFor,
  decisionsForSymbol,
  fillsForWallet,
  insertAgentWallet,
  insertDecision,
  insertFill,
  insertLedgerEntry,
  latestPerSymbol,
  ledgerForWallet,
  walletsForOwner,
} from "./db.ts";
import type { DecisionRow } from "./types";

function row(symbol: string, reason: string): Omit<DecisionRow, "id"> {
  return {
    recordedAt: "2026-12-04T15:07:00.000Z",
    symbol,
    published: null,
    pool: null,
    gapBps: null,
    kind: "refuse",
    reason,
    txHash: null,
  };
}

test("latest row per symbol follows the watchlist and history stays newest first", () => {
  const path = join(mkdtempSync(join(tmpdir(), "stackr-")), "test.sqlite");
  insertDecision(path, row("NVDAc", "older"));
  insertDecision(path, row("TSLAc", "tesla"));
  insertDecision(path, row("NVDAc", "newer"));

  const latest = latestPerSymbol(path, ["AAPLc", "NVDAc", "TSLAc"]);
  assert.deepEqual(
    latest.map((item) => item.symbol),
    ["NVDAc", "TSLAc"],
  );
  assert.equal(latest[0]?.reason, "newer");

  const history = decisionsForSymbol(path, "NVDAc", 10);
  assert.deepEqual(
    history.map((item) => item.reason),
    ["newer", "older"],
  );
});

function freshPath() {
  return join(mkdtempSync(join(tmpdir(), "stackr-")), "test.sqlite");
}

test("one wallet per owner, agent, and network; owner matching ignores case", () => {
  const path = freshPath();
  const first = insertAgentWallet(path, {
    owner: "0xAAAAaaaaAAAAaaaaAAAAaaaaAAAAaaaaAAAAaaaa",
    agent: "gap",
    address: "0x1111111111111111111111111111111111111111",
    cdpName: "stackr-gap-aaaa",
    network: "base",
  });
  const again = insertAgentWallet(path, {
    owner: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    agent: "gap",
    address: "0x2222222222222222222222222222222222222222",
    cdpName: "other",
    network: "base",
  });
  assert.equal(again.id, first.id);
  assert.equal(again.address, "0x1111111111111111111111111111111111111111");

  insertAgentWallet(path, {
    owner: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    agent: "research",
    address: "0x3333333333333333333333333333333333333333",
    cdpName: "stackr-research-aaaa",
    network: "base",
  });
  assert.deepEqual(
    walletsForOwner(path, "0xAAAAaaaaAAAAaaaaAAAAaaaaAAAAaaaaAAAAaaaa").map((w) => w.agent),
    ["gap", "research"],
  );
  assert.equal(agentWalletFor(path, "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "gap", "base"), null);
});

test("the same transaction is recorded once in the ledger and in fills", () => {
  const path = freshPath();
  const wallet = insertAgentWallet(path, {
    owner: "0xcccccccccccccccccccccccccccccccccccccccc",
    agent: "gap",
    address: "0x4444444444444444444444444444444444444444",
    cdpName: "stackr-gap-cccc",
    network: "base",
  });

  const deposit = {
    walletId: wallet.id,
    kind: "deposit" as const,
    amount: 5_000_000n,
    txHash: "0xABC",
    recordedAt: "2026-12-05T10:00:00.000Z",
  };
  assert.equal(insertLedgerEntry(path, deposit), true);
  assert.equal(insertLedgerEntry(path, { ...deposit, txHash: "0xabc" }), false);
  assert.deepEqual(
    ledgerForWallet(path, wallet.id).map((e) => e.amount),
    [5_000_000n],
  );

  const fill = {
    walletId: wallet.id,
    decisionId: null,
    side: "buy" as const,
    symbol: "NVDAc",
    tokenAddress: "0xB20000000000000000000078ee7ce2fE4908108C",
    usdcAmount: 5_000_000n,
    tokenAmount: 2_500_000n,
    gasCostWei: 12_345n,
    txHash: "0xdef",
    recordedAt: "2026-12-05T10:01:00.000Z",
  };
  assert.equal(insertFill(path, fill), true);
  assert.equal(insertFill(path, fill), false);
  const [stored] = fillsForWallet(path, wallet.id);
  assert.equal(stored?.tokenAmount, 2_500_000n);
  assert.equal(stored?.gasCostWei, 12_345n);
});

test("decisions keep an owner and agent wallet, and shared rows leave them null", () => {
  const path = freshPath();
  insertDecision(path, row("OWNEDc", "shared"));
  insertDecision(path, {
    ...row("OWNEDc", "mine"),
    owner: "0xDDDDddddDDDDddddDDDDddddDDDDddddDDDDdddd",
    agentWallet: "0x5555555555555555555555555555555555555555",
  });
  const [mine, shared] = decisionsForSymbol(path, "OWNEDc", 10);
  assert.equal(mine?.owner, "0xdddddddddddddddddddddddddddddddddddddddd");
  assert.equal(mine?.agentWallet, "0x5555555555555555555555555555555555555555");
  assert.equal(shared?.owner, null);
});
