import assert from "node:assert/strict";
import test from "node:test";
import { decide } from "./rule.ts";

const base = { feedFresh: true, minGapBps: 100 };

test("buys when the pool is cheap enough", () => {
  const decision = decide({ ...base, published: 100, pool: 98 });
  assert.equal(decision.kind, "buy");
  assert.equal(decision.gapBps, -200);
});

test("sells when the pool is rich enough", () => {
  const decision = decide({ ...base, published: 100, pool: 102 });
  assert.equal(decision.kind, "sell");
});

test("refuses a gap inside the cost", () => {
  const decision = decide({ ...base, published: 100, pool: 100.5 });
  assert.equal(decision.kind, "refuse");
  assert.equal(decision.reason, "gap is inside the cost");
});

const cap = 25_000_000n; // 25 USDC
const held = (usdcRaw: bigint, tokenRaw: bigint) => ({ usdcRaw, tokenRaw, tokenDecimals: 8, capUsdc: cap });

test("without holdings the decision carries no size", () => {
  assert.equal(decide({ ...base, published: 100, pool: 98 }).amountIn, null);
});

test("sell with nothing held refuses", () => {
  const decision = decide({ ...base, published: 100, pool: 102, holdings: held(50_000_000n, 0n) });
  assert.equal(decision.kind, "refuse");
  assert.equal(decision.amountIn, null);
  assert.equal(decision.gapBps, 200);
});

test("sell is capped by the trade cap and by what is held", () => {
  // Price 102 USDC: the cap is worth 25 / 102 = 0.24509803 tokens.
  const capped = decide({ ...base, published: 100, pool: 102, holdings: held(0n, 500_000_000n) });
  assert.equal(capped.kind, "sell");
  assert.equal(capped.amountIn, 24_509_803n);
  const partial = decide({ ...base, published: 100, pool: 102, holdings: held(0n, 10_000_000n) });
  assert.equal(partial.kind, "sell");
  assert.equal(partial.amountIn, 10_000_000n);
});

test("sell of dust refuses", () => {
  // 0.001 token at 102 USDC is about 0.1 USDC.
  const decision = decide({ ...base, published: 100, pool: 102, holdings: held(0n, 100_000n) });
  assert.equal(decision.kind, "refuse");
});

test("buy is capped by the cap and by the USDC on hand", () => {
  const capped = decide({ ...base, published: 100, pool: 98, holdings: held(100_000_000n, 0n) });
  assert.equal(capped.kind, "buy");
  assert.equal(capped.amountIn, cap);
  const partial = decide({ ...base, published: 100, pool: 98, holdings: held(7_000_000n, 0n) });
  assert.equal(partial.amountIn, 7_000_000n);
});

test("buy with no USDC or dust USDC refuses", () => {
  assert.equal(decide({ ...base, published: 100, pool: 98, holdings: held(0n, 0n) }).kind, "refuse");
  assert.equal(decide({ ...base, published: 100, pool: 98, holdings: held(900_000n, 0n) }).kind, "refuse");
});

test("refuses a stale or missing price", () => {
  const stale = decide({ ...base, published: 100, pool: 90, feedFresh: false });
  assert.equal(stale.kind, "refuse");
  assert.equal(stale.gapBps, -1000);
  assert.equal(decide({ ...base, published: null, pool: 90 }).kind, "refuse");
  assert.equal(decide({ ...base, published: null, pool: 90 }).gapBps, null);
});
