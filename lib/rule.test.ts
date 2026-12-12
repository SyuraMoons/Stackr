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

test("buy stops at the position limit, and shrinks to fit the room left", () => {
  // Pool 98, 8 decimals. 1 token = 98 USDC held. Limit 100 leaves 2 USDC of room.
  const limited = (tokenRaw: bigint) => ({ ...held(100_000_000n, tokenRaw), maxPositionUsdc: 100_000_000n });
  const empty = decide({ ...base, published: 100, pool: 98, holdings: limited(0n) });
  assert.equal(empty.amountIn, cap);
  const nearlyFull = decide({ ...base, published: 100, pool: 98, holdings: limited(100_000_000n) });
  assert.equal(nearlyFull.kind, "buy");
  assert.equal(nearlyFull.amountIn, 2_000_000n);
  const full = decide({ ...base, published: 100, pool: 98, holdings: limited(102_000_000n) });
  assert.equal(full.kind, "refuse");
  assert.match(full.reason, /position limit/);
  // The limit never blocks a sell.
  const sell = decide({ ...base, published: 100, pool: 102, holdings: limited(500_000_000n) });
  assert.equal(sell.kind, "sell");
});

test("a gap that stays open stops buying once the position is full", () => {
  // Repeat the same cheap-pool tick, filling each buy at the pool price, as the worker would.
  let usdcRaw = 1_000_000_000n;
  let tokenRaw = 0n;
  let buys = 0;
  for (let tick = 0; tick < 50; tick += 1) {
    const decision = decide({
      ...base,
      published: 100,
      pool: 98,
      holdings: { ...held(usdcRaw, tokenRaw), maxPositionUsdc: 100_000_000n },
    });
    if (decision.kind !== "buy" || decision.amountIn === null) break;
    usdcRaw -= decision.amountIn;
    tokenRaw += (decision.amountIn * 100_000_000n) / 98_000_000n;
    buys += 1;
  }
  // Four buys of 25 fill the 100 limit (less rounding dust), then every later tick refuses.
  assert.equal(buys, 4);
  assert.equal(usdcRaw, 900_000_000n);
});

test("a falling price frees no room: the position counts at cost when that is higher", () => {
  // Bought 100 USDC of the token, now worth 70 at the pool. Market value alone would allow 30 more.
  const holdings = { ...held(100_000_000n, 100_000_000n), maxPositionUsdc: 100_000_000n, costBasisUsdc: 100_000_000n };
  const decision = decide({ ...base, published: 100, pool: 70, holdings });
  assert.equal(decision.kind, "refuse");
  assert.match(decision.reason, /position limit/);
  // Without the cost basis the same wallet would buy again.
  const marketOnly = decide({ ...base, published: 100, pool: 70, holdings: { ...holdings, costBasisUsdc: undefined } });
  assert.equal(marketOnly.kind, "buy");
  assert.equal(marketOnly.amountIn, cap);
});

test("a limit below the per-trade cap shrinks the buy instead of refusing", () => {
  const decision = decide({ ...base, published: 100, pool: 98, holdings: { ...held(100_000_000n, 0n), maxPositionUsdc: 10_000_000n } });
  assert.equal(decision.kind, "buy");
  assert.equal(decision.amountIn, 10_000_000n);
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

test("a closed market refuses with its own reason, not the generic stale one", () => {
  const closed = decide({ ...base, published: 100, pool: 90, feedFresh: false, staleReason: "outside US market hours: weekend" });
  assert.equal(closed.kind, "refuse");
  assert.equal(closed.reason, "outside US market hours: weekend");
});

test("a sell with only dust says so", () => {
  const dust = decide({ ...base, published: 100, pool: 102, holdings: held(100_000_000n, 500_000n) });
  assert.equal(dust.kind, "refuse");
  assert.match(dust.reason, /less than \$1/);
});
