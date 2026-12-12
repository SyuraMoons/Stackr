import assert from "node:assert/strict";
import test from "node:test";
import { bookTicks, buildBook } from "./bookMath";

const Q96 = 2n ** 96n;

/** sqrtPriceX96 for a raw price (token1 per token0), both tokens at the same decimals. */
function sqrtX96(rawPrice: number): bigint {
  return BigInt(Math.round(Math.sqrt(rawPrice) * Number(Q96)));
}

const base = {
  tickSpacing: 10,
  usdcDecimals: 6,
  tokenDecimals: 6,
  feePips: 0,
  buckets: 5,
};

test("a flat pool gives bids below and asks above the mid, each cumulative total rising", () => {
  const book = buildBook({
    ...base,
    sqrtPriceX96: sqrtX96(100), // stock is token0, so USDC per share is 100
    tick: Math.floor(Math.log(100) / Math.log(1.0001)),
    liquidity: 5_000_000_000_000n,
    token0IsUsdc: false,
    liquidityNet: new Map(),
  });
  assert.ok(Math.abs(book.mid - 100) < 0.001);
  assert.equal(book.asks.length, 5);
  assert.equal(book.bids.length, 5);
  for (const ask of book.asks) assert.ok(ask.price >= book.mid);
  for (const bid of book.bids) assert.ok(bid.price <= book.mid);
  for (let i = 1; i < 5; i += 1) {
    assert.ok(book.asks[i].price > book.asks[i - 1].price);
    assert.ok(book.bids[i].price < book.bids[i - 1].price);
    assert.ok(book.asks[i].cumUsd > book.asks[i - 1].cumUsd);
    assert.ok(book.bids[i].cumUsd > book.bids[i - 1].cumUsd);
  }
});

test("a level's usd and shares match the closed form for one bucket", () => {
  const liquidity = 1_000_000_000_000n;
  const tick = 46_050;
  const book = buildBook({ ...base, sqrtPriceX96: sqrtX96(1.0001 ** tick), tick, liquidity, token0IsUsdc: false, liquidityNet: new Map() });
  // Second ask level is the whole bucket [tick 46060, 46070].
  const sa = 1.0001 ** (46_060 / 2);
  const sb = 1.0001 ** (46_070 / 2);
  const shares = (Number(liquidity) * (1 / sa - 1 / sb)) / 1e6;
  const usd = (Number(liquidity) * (sb - sa)) / 1e6;
  assert.ok(Math.abs(book.asks[1].shares - shares) / shares < 1e-6);
  assert.ok(Math.abs(book.asks[1].usd - usd) / usd < 1e-6);
});

test("crossing an initialised tick changes the liquidity behind it", () => {
  const tick = 46_050;
  const input = { ...base, sqrtPriceX96: sqrtX96(1.0001 ** tick), tick, liquidity: 1_000_000_000_000n, token0IsUsdc: false };
  const flat = buildBook({ ...input, liquidityNet: new Map() });
  const stepped = buildBook({ ...input, liquidityNet: new Map([[46_060, 1_000_000_000_000n]]) });
  // The first ask bucket ends at 46_060. The next one then has double the liquidity.
  assert.ok(Math.abs(stepped.asks[0].usd - flat.asks[0].usd) < 1e-9);
  assert.ok(Math.abs(stepped.asks[1].usd / flat.asks[1].usd - 2) < 1e-6);
});

test("the fee widens the book: asks cost more and bids pay less", () => {
  const tick = 46_050;
  const input = { ...base, sqrtPriceX96: sqrtX96(1.0001 ** tick), tick, liquidity: 1_000_000_000_000n, token0IsUsdc: false, liquidityNet: new Map<number, bigint>() };
  const free = buildBook(input);
  const fee = buildBook({ ...input, feePips: 500 });
  assert.ok(Math.abs(fee.asks[0].price / free.asks[0].price - 1.0005) < 1e-9);
  assert.ok(Math.abs(fee.bids[0].price / free.bids[0].price - 0.9995) < 1e-9);
});

test("with USDC as token0 the book still has asks above the mid and bids below it", () => {
  // Raw price is stock per USDC here, so 1 / 100 for a $100 share.
  const tick = Math.floor(Math.log(1 / 100) / Math.log(1.0001));
  const book = buildBook({
    ...base,
    sqrtPriceX96: sqrtX96(1 / 100),
    tick,
    liquidity: 5_000_000_000_000n,
    token0IsUsdc: true,
    liquidityNet: new Map(),
  });
  assert.ok(Math.abs(book.mid - 100) < 0.5);
  assert.ok(book.asks.length > 0 && book.bids.length > 0);
  for (const ask of book.asks) assert.ok(ask.price >= book.mid - 0.5);
  for (const bid of book.bids) assert.ok(bid.price <= book.mid + 0.5);
  assert.ok(book.asks[0].price < book.asks[book.asks.length - 1].price);
  assert.ok(book.bids[0].price > book.bids[book.bids.length - 1].price);
});

test("different decimals still give dollar prices", () => {
  // Stock has 8 decimals, USDC 6. A $100 share is raw 100 * 1e8 / 1e6... raw price = 100 * 1e6 / 1e8.
  const raw = (100 * 1e6) / 1e8;
  const tick = Math.floor(Math.log(raw) / Math.log(1.0001));
  const book = buildBook({
    ...base,
    tokenDecimals: 8,
    sqrtPriceX96: sqrtX96(raw),
    tick,
    liquidity: 5_000_000_000_000n,
    token0IsUsdc: false,
    liquidityNet: new Map(),
  });
  assert.ok(Math.abs(book.mid - 100) < 0.5);
  assert.ok(book.asks[0].price > 99 && book.asks[0].price < 101);
});

test("bookTicks lists the bucket edges the walk reads", () => {
  const ticks = bookTicks(46_052, 10, 2);
  for (const edge of [46_050, 46_060, 46_070, 46_040]) assert.ok(ticks.includes(edge));
});
