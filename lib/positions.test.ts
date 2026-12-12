import assert from "node:assert/strict";
import test from "node:test";
import { computePositions, type PositionInput } from "./positions.ts";
import type { FillRow, LedgerRow } from "./types";

const NVDA = "0xb20000000000000000000078ee7ce2fe4908108c";
const near = (a: number | null, b: number, tol = 1e-9) => assert.ok(a !== null && Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

let id = 0;
const fill = (side: FillRow["side"], usdc: bigint, tokens: bigint, recordedAt: string): FillRow => {
  id += 1;
  return { id, walletId: 1, decisionId: null, side, symbol: "NVDAc", tokenAddress: NVDA, usdcAmount: usdc, tokenAmount: tokens, gasCostWei: null, txHash: `0x${id}`, recordedAt };
};
const entry = (kind: LedgerRow["kind"], amount: bigint, recordedAt: string): LedgerRow => {
  id += 1;
  return { id, walletId: 1, kind, amount, token: NVDA, txHash: `0x${id}`, recordedAt };
};

const input = (over: Partial<PositionInput>): PositionInput => ({
  fills: [],
  ledger: [],
  balances: [{ symbol: "NVDAc", raw: 0n, shares: null }],
  symbolByToken: { [NVDA]: "NVDAc" },
  publishedAt: () => 100,
  publishedNow: { NVDAc: 120 },
  ...over,
});

test("a buy then a partial sell gives the average cost, the open profit and the profit already taken", () => {
  // Buy 2 tokens for 200 USDC, sell 1 token for 130: cost 100 leaves, 30 realized. 1 token left, cost 100, worth 120.
  const [p] = computePositions(
    input({
      fills: [fill("buy", 200_000_000n, 200_000_000n, "2026-01-01T00:00:00Z"), fill("sell", 130_000_000n, 100_000_000n, "2026-01-02T00:00:00Z")],
      balances: [{ symbol: "NVDAc", raw: 100_000_000n, shares: "1.0" }],
    }),
  );
  assert.equal(p.symbol, "NVDAc");
  near(p.avgCost, 100);
  near(p.costBasis, 100);
  near(p.value, 120);
  near(p.unrealized, 20);
  near(p.unrealizedPct, 0.2);
  near(p.realized, 30);
  assert.equal(p.lastTradeAt, "2026-01-02T00:00:00Z");
});

test("stock sent in counts at its published value that day", () => {
  const [p] = computePositions(
    input({
      ledger: [entry("deposit", 200_000_000n, "2026-01-01T00:00:00Z")],
      balances: [{ symbol: "NVDAc", raw: 200_000_000n, shares: null }],
      publishedAt: () => 90,
    }),
  );
  near(p.costBasis, 180);
  near(p.avgCost, 90);
  near(p.unrealized, 60);
  assert.equal(p.lastTradeAt, null);
});

test("a deposit with no logged price leaves the cost unknown rather than guessed", () => {
  const [p] = computePositions(
    input({
      ledger: [entry("deposit", 100_000_000n, "2026-01-01T00:00:00Z")],
      balances: [{ symbol: "NVDAc", raw: 100_000_000n, shares: null }],
      publishedAt: () => null,
    }),
  );
  assert.equal(p.avgCost, null);
  assert.equal(p.unrealized, null);
  near(p.value, 120);
});

test("a balance the log cannot account for leaves the cost unknown", () => {
  const [p] = computePositions(
    input({
      fills: [fill("buy", 100_000_000n, 100_000_000n, "2026-01-01T00:00:00Z")],
      balances: [{ symbol: "NVDAc", raw: 300_000_000n, shares: null }],
    }),
  );
  assert.equal(p.costBasis, null);
  assert.equal(p.realized, null);
  near(p.value, 360);
});

test("stock withdrawn leaves at its average cost and is not a profit", () => {
  const [p] = computePositions(
    input({
      fills: [fill("buy", 200_000_000n, 200_000_000n, "2026-01-01T00:00:00Z")],
      ledger: [entry("withdrawal", 100_000_000n, "2026-01-02T00:00:00Z")],
      balances: [{ symbol: "NVDAc", raw: 100_000_000n, shares: null }],
    }),
  );
  near(p.costBasis, 100);
  near(p.realized, 0);
});

test("a wallet holding no stock has no positions", () => {
  assert.deepEqual(computePositions(input({})), []);
});

test("no published price now leaves the value and profit unknown", () => {
  const [p] = computePositions(
    input({
      fills: [fill("buy", 100_000_000n, 100_000_000n, "2026-01-01T00:00:00Z")],
      balances: [{ symbol: "NVDAc", raw: 100_000_000n, shares: null }],
      publishedNow: { NVDAc: null },
    }),
  );
  near(p.costBasis, 100);
  assert.equal(p.value, null);
  assert.equal(p.unrealized, null);
});
