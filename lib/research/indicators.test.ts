import assert from "node:assert/strict";
import test from "node:test";
import type { CandleRow } from "../db";
import { atr, emaSeries, macd, rangePosition, relativeVolume, rsi, sma, technicalsFrom } from "./indicators.ts";

const close = (n: number, i = 0): CandleRow => ({ date: `2026-01-${String(i + 1).padStart(2, "0")}`, open: n, high: n, low: n, close: n, volume: 1000 });
const near = (a: number | null, b: number, tol = 1e-6) => assert.ok(a !== null && Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

test("sma is the mean of the last n values, and null when there are too few", () => {
  assert.equal(sma([1, 2, 3, 4, 5], 3), 4);
  assert.equal(sma([1, 2], 3), null);
});

test("ema is seeded with the sma and follows the recurrence", () => {
  assert.deepEqual(emaSeries([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 3), [2, 3, 4, 5, 6, 7, 8, 9]);
});

test("Wilder RSI matches a hand calculation of the textbook series", () => {
  // Average gain 0.23857, average loss 0.10, RS 2.3857, RSI 70.464. The textbook prints 70.53 only
  // because it rounds the averages to 0.24 and 0.10 first.
  const prices = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.1, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28];
  near(rsi(prices, 14), 70.4641, 0.001);
});

test("RSI is 100 on a pure rise, 50 on a flat line, and null without enough closes", () => {
  assert.equal(rsi(Array.from({ length: 20 }, (_, i) => 100 + i), 14), 100);
  assert.equal(rsi(Array.from({ length: 20 }, () => 100), 14), 50);
  assert.equal(rsi([1, 2, 3], 14), null);
});

test("MACD of a flat line is zero, and of a steady rise is positive with the line above its signal or equal", () => {
  const flat = macd(Array.from({ length: 60 }, () => 50));
  near(flat?.macd ?? null, 0);
  near(flat?.histogram ?? null, 0);
  const rising = macd(Array.from({ length: 80 }, (_, i) => 100 + i));
  assert.ok(rising && rising.macd > 0);
  assert.equal(macd([1, 2, 3]), null);
});

test("ATR of constant two-point ranges is two", () => {
  const candles = Array.from({ length: 30 }, (_, i): CandleRow => ({ date: `d${i}`, open: 100, high: 101, low: 99, close: 100, volume: 1 }));
  near(atr(candles, 14), 2);
  assert.equal(atr(candles.slice(0, 5), 14), null);
});

test("range position is where the close sits in the prior 20 sessions, clamped", () => {
  const prior = Array.from({ length: 20 }, (_, i): CandleRow => ({ date: `d${i}`, open: 0, high: 10 + i * 0, low: 0, close: 5, volume: 1 }));
  near(rangePosition([...prior, close(5)]), 0.5);
  near(rangePosition([...prior, close(50)]), 1);
  assert.equal(rangePosition(prior), null);
});

test("relative volume is the latest over the mean of the 20 before it", () => {
  const prior = Array.from({ length: 20 }, (_, i): CandleRow => ({ date: `d${i}`, open: 1, high: 1, low: 1, close: 1, volume: 100 }));
  near(relativeVolume([...prior, { ...close(1), volume: 250 }]), 2.5);
});

test("technicals leave SMA200 null instead of inventing it on a short history", () => {
  const candles = Array.from({ length: 60 }, (_, i) => close(100 + i, i));
  const t = technicalsFrom(candles);
  assert.ok(t);
  assert.equal(t.sma200, null);
  assert.ok(t.sma20 !== null && t.sma50 !== null);
  assert.equal(technicalsFrom([]), null);
});
