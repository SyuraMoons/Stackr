import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import test from "node:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  agentWalletFor,
  decisionsForSymbol,
  fillsForWallet,
  eligibilityForOwner,
  hasStickyRefusal,
  insertAgentWallet,
  insertEligibility,
  insertDecision,
  insertFill,
  insertLedgerEntry,
  latestPerSymbol,
  ledgerForWallet,
  llmCallsToday,
  stampManualRun,
  takeLlmCall,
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

test("a US refusal sticks to the owner, and other refusals do not", () => {
  const path = freshPath();
  const owner = "0xEEEEeeeeEEEEeeeeEEEEeeeeEEEEeeeeEEEEeeee";
  assert.equal(hasStickyRefusal(path, owner), false);

  insertEligibility(path, { owner, attestedNotUs: false, country: "ID", allowed: false, sticky: false, reason: "no tick" });
  assert.equal(hasStickyRefusal(path, owner), false);

  insertEligibility(path, { owner, attestedNotUs: true, country: "US", allowed: false, sticky: true, reason: "US" });
  assert.equal(hasStickyRefusal(path, owner.toLowerCase()), true);
  assert.equal(hasStickyRefusal(path, "0x1212121212121212121212121212121212121212"), false);
  assert.deepEqual(
    eligibilityForOwner(path, owner).map((row) => row.allowed),
    [false, false],
  );
});

test("ledger rows remember which token moved", () => {
  const path = freshPath();
  const wallet = insertAgentWallet(path, {
    owner: "0xFFFFffffFFFFffffFFFFffffFFFFffffFFFFffff",
    agent: "gap",
    address: "0x7777777777777777777777777777777777777777",
    cdpName: "sx-gap-token-test",
    network: "base",
  });
  insertLedgerEntry(path, { walletId: wallet.id, kind: "withdrawal", amount: 1n, txHash: "0xaaa1", recordedAt: "2026-12-05T10:00:00.000Z" });
  insertLedgerEntry(path, {
    walletId: wallet.id,
    kind: "withdrawal",
    amount: 2n,
    token: "0xB20000000000000000000078ee7ce2fE4908108C",
    txHash: "0xaaa2",
    recordedAt: "2026-12-05T10:01:00.000Z",
  });
  const [stock, usdc] = ledgerForWallet(path, wallet.id);
  assert.equal(stock?.token, "0xb20000000000000000000078ee7ce2fe4908108c");
  assert.equal(usdc?.token, null);
});

test("a wallet starts paused, so nothing trades it until its owner presses Start", async () => {
  const { isWalletLocked, isWalletPaused, setWalletPaused, tryLockWallet } = await import("./db.ts");
  const path = join(mkdtempSync(join(tmpdir(), "stackr-")), "test.sqlite");
  const wallet = insertAgentWallet(path, {
    owner: "0x00000000000000000000000000000000000000aa",
    agent: "gap",
    address: "0x00000000000000000000000000000000000000bb",
    cdpName: "sx-pause",
    network: "base",
  });
  assert.equal(wallet.pausedAt, wallet.createdAt);
  assert.equal(isWalletPaused(path, wallet.id), true);

  // Start.
  setWalletPaused(path, wallet.id, false);
  assert.equal(isWalletPaused(path, wallet.id), false);

  // Calling create again returns the stored wallet and does not pause it again.
  const again = insertAgentWallet(path, {
    owner: "0x00000000000000000000000000000000000000aa",
    agent: "gap",
    address: "0x00000000000000000000000000000000000000bb",
    cdpName: "sx-pause",
    network: "base",
  });
  assert.equal(again.pausedAt, null);

  setWalletPaused(path, wallet.id, true);
  assert.equal(isWalletPaused(path, wallet.id), true);
  assert.ok(agentWalletFor(path, wallet.owner, "gap", "base")?.pausedAt);

  setWalletPaused(path, wallet.id, false);
  assert.equal(isWalletPaused(path, wallet.id), false);
  assert.equal(agentWalletFor(path, wallet.owner, "gap", "base")?.pausedAt, null);

  assert.equal(isWalletLocked(path, wallet.id), false);
  assert.ok(tryLockWallet(path, wallet.id, "run", 60_000));
  assert.equal(isWalletLocked(path, wallet.id), true);
});

test("a paused wallet refuses to sign, read fresh at every send", async () => {
  const { setWalletPaused } = await import("./db.ts");
  const { realRunDeps } = await import("./runDeps.ts");
  const { SwapRefusal } = await import("./swap.ts");
  const path = join(mkdtempSync(join(tmpdir(), "stackr-")), "test.sqlite");
  const wallet = insertAgentWallet(path, {
    owner: "0x00000000000000000000000000000000000000cc",
    agent: "research",
    address: "0x00000000000000000000000000000000000000dd",
    cdpName: "sx-pause-send",
    network: "base",
  });
  const config = { network: "base", watchlist: [], walletRpcUrl: "http://127.0.0.1:1", databasePath: path };
  const deps = realRunDeps(config as unknown as Parameters<typeof realRunDeps>[0]);
  const tx = { to: "0x00000000000000000000000000000000000000ee" as const, value: 0n };

  // The wallet row the run holds still says unpaused; the database is what counts.
  setWalletPaused(path, wallet.id, true);
  await assert.rejects(
    deps.send(wallet, tx, {} as Parameters<typeof deps.send>[2]),
    (error: unknown) => error instanceof SwapRefusal && /Paused by the owner/.test(error.message),
  );

  setWalletPaused(path, wallet.id, false);
  await assert.rejects(deps.send(wallet, tx, {} as Parameters<typeof deps.send>[2]), (error: unknown) =>
    !(error instanceof Error && /Paused by the owner/.test(error.message)),
  );
});

test("the testnet oracle pushes a price only when it moved, was never set, or is an hour old", async () => {
  const { needsPush } = await import("./testnet.ts");
  const now = 1_800_000_000n;
  assert.equal(needsPush(0n, 0n, 128_000_000n, now), true);
  assert.equal(needsPush(128_000_000n, now - 60n, 128_050_000n, now), false); // 3.9 bps
  assert.equal(needsPush(128_000_000n, now - 60n, 128_200_000n, now), true); // 15.6 bps
  assert.equal(needsPush(128_000_000n, now - 60n, 127_800_000n, now), true); // down 15.6 bps
  assert.equal(needsPush(128_000_000n, now - 3_600n, 128_000_000n, now), true);
});

test("setWalletPaused logs a pause or resume only when the state changes", async () => {
  const { pauseEventsForWallet, setWalletPaused, isWalletPaused } = await import("./db.ts");
  const path = join(mkdtempSync(join(tmpdir(), "stackr-pause-")), "db.sqlite");
  const wallet = insertAgentWallet(path, {
    owner: "0x1111111111111111111111111111111111111111",
    agent: "gap",
    address: "0x2222222222222222222222222222222222222222",
    cdpName: "pause-test",
    network: "base-sepolia",
  });
  // A new wallet is stored paused, with no event: pausing it again logs nothing, the first Start logs a resume.
  setWalletPaused(path, wallet.id, true, new Date("2026-12-12T09:59:00Z"));
  assert.deepEqual(pauseEventsForWallet(path, wallet.id), []);
  setWalletPaused(path, wallet.id, false, new Date("2026-12-12T10:00:00Z"));
  setWalletPaused(path, wallet.id, true, new Date("2026-12-12T10:01:00Z"));
  setWalletPaused(path, wallet.id, true, new Date("2026-12-12T10:02:00Z"));
  assert.equal(isWalletPaused(path, wallet.id), true);
  setWalletPaused(path, wallet.id, false, new Date("2026-12-12T10:03:00Z"));
  setWalletPaused(path, wallet.id, false, new Date("2026-12-12T10:04:00Z"));
  assert.equal(isWalletPaused(path, wallet.id), false);
  assert.deepEqual(pauseEventsForWallet(path, wallet.id), [
    { kind: "resume", at: "2026-12-12T10:00:00.000Z" },
    { kind: "pause", at: "2026-12-12T10:01:00.000Z" },
    { kind: "resume", at: "2026-12-12T10:03:00.000Z" },
  ]);
});

test("model calls stop at the wallet's daily allowance and at the ceiling for all wallets, and reset each UTC day", () => {
  const path = join(mkdtempSync(join(tmpdir(), "stackr-")), "test.sqlite");
  const day1 = Date.parse("2026-12-12T10:00:00Z");
  const limits = (id: number) => [
    { scope: `wallet:${id}`, limit: 2 },
    { scope: "all", limit: 3 },
  ];
  assert.equal(takeLlmCall(path, limits(1), day1), true);
  assert.equal(takeLlmCall(path, limits(1), day1), true);
  // Wallet 1 is at its allowance; a refused call counts nowhere.
  assert.equal(takeLlmCall(path, limits(1), day1), false);
  assert.equal(llmCallsToday(path, "all", day1), 2);
  // Wallet 2 has its own allowance but meets the shared ceiling.
  assert.equal(takeLlmCall(path, limits(2), day1), true);
  assert.equal(takeLlmCall(path, limits(2), day1), false);
  assert.equal(llmCallsToday(path, "wallet:2", day1), 1);
  // A new UTC day starts every counter at zero.
  assert.equal(takeLlmCall(path, limits(1), day1 + 86_400_000), true);
});

test("a wallet may be run by hand once per cooldown", () => {
  const path = join(mkdtempSync(join(tmpdir(), "stackr-")), "test.sqlite");
  const t = 1_000_000;
  assert.equal(stampManualRun(path, 1, 60_000, t), 0);
  assert.equal(stampManualRun(path, 1, 60_000, t + 15_000), 45_000);
  // Another wallet is not held up.
  assert.equal(stampManualRun(path, 2, 60_000, t + 15_000), 0);
  assert.equal(stampManualRun(path, 1, 60_000, t + 60_000), 0);
});
