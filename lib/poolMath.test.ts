import assert from "node:assert/strict";
import test from "node:test";
import {
  currentTickDepthUsdc,
  humanMultiplier,
  roundTripCostBps,
  tradeThresholdBps,
  usdcPerToken,
} from "./poolMath.ts";

// NVDAc/USDC pool 0xF668e21993f0ACd7ab00BB1cFbAeD0df28A3C8EC slot0 and liquidity,
// read on Base on 4 Dec 2026. token0 is USDC (6 decimals), token1 is NVDAc (8).
const sqrtPriceX96 = 0xda8b3c1eee4cf80000000000n;
const liquidity = 0xaa9e77ab030n;

test("slot0 price is USDC per token, near the pool's printed price", () => {
  const price = usdcPerToken({
    sqrtPriceX96,
    token0IsUsdc: true,
    usdcDecimals: 6,
    tokenDecimals: 8,
  });
  assert.ok(Math.abs(price - 137.215321608) < 1e-6, `price was ${price}`);
});

test("the same pool price survives a flipped token order", () => {
  const direct = usdcPerToken({
    sqrtPriceX96,
    token0IsUsdc: true,
    usdcDecimals: 6,
    tokenDecimals: 8,
  });
  const flipped = usdcPerToken({
    sqrtPriceX96: 2n ** 192n / sqrtPriceX96,
    token0IsUsdc: false,
    usdcDecimals: 6,
    tokenDecimals: 8,
  });
  assert.ok(Math.abs(flipped - direct) / direct < 1e-6);
});

test("the current tick can fill a 25 USDC trade", () => {
  const depth = currentTickDepthUsdc({
    sqrtPriceX96,
    liquidity,
    tickSpacing: 10,
    token0IsUsdc: true,
    usdcDecimals: 6,
    tokenDecimals: 8,
  });
  assert.ok(depth > 6_000 && depth < 8_000, `depth was ${depth}`);
});

test("round trip on that tick is the fee twice, plus a small impact", () => {
  const depth = 6_865;
  const cost = roundTripCostBps({ fee: 500, depthUsdc: depth, maxTradeUsd: 25, tickSpacing: 10 });
  assert.ok(cost > 10 && cost < 11, `cost was ${cost}`);
  assert.equal(tradeThresholdBps(100, cost), 100);
  assert.equal(tradeThresholdBps(5, cost), Math.ceil(cost));
});

test("a tick shallower than the trade is not a fill", () => {
  const cost = roundTripCostBps({ fee: 500, depthUsdc: 10, maxTradeUsd: 25, tickSpacing: 10 });
  assert.equal(cost, Number.POSITIVE_INFINITY);
  assert.equal(tradeThresholdBps(100, cost), Number.POSITIVE_INFINITY);
});

test("multiplier stays a share factor and a wad is scaled down", () => {
  assert.equal(humanMultiplier(1.00053794), 1.00053794);
  assert.equal(humanMultiplier("1"), 1);
  assert.equal(humanMultiplier(10n ** 18n), 1);
  assert.equal(humanMultiplier(null), null);
  assert.equal(humanMultiplier(0), null);
});
