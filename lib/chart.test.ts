import assert from "node:assert/strict";
import { test } from "node:test";
import { fillToTrade, gapPercent, snapToBar, toBars, toLivePoints, tradeDate } from "./chart";

test("bars are sorted oldest first with one per date", () => {
  const bars = toBars([
    { date: "2026-01-03", open: 1, high: 2, low: 1, close: 2, volume: 5 },
    { date: "2026-01-02", open: 1, high: 2, low: 1, close: 1.5, volume: 4 },
    { date: "2026-01-03", open: 1, high: 3, low: 1, close: 2.5, volume: 6 },
  ]);
  assert.deepEqual(bars.map((b) => b.time), ["2026-01-02", "2026-01-03"]);
  assert.equal(bars[1].close, 2.5);
});

test("live points are sorted, de-duplicated by second, and skip bad times", () => {
  const points = toLivePoints([
    { recordedAt: "2026-01-01T00:00:10.500Z", published: 2, pool: 2, gapBps: 0 },
    { recordedAt: "2026-01-01T00:00:05.000Z", published: 1, pool: 1.1, gapBps: 100 },
    { recordedAt: "2026-01-01T00:00:10.900Z", published: 3, pool: 3, gapBps: 0 },
    { recordedAt: "nope", published: 9, pool: 9, gapBps: 0 },
  ]);
  assert.equal(points.length, 2);
  assert.ok(points[0].time < points[1].time);
  assert.equal(points[1].published, 3);
});

test("a fill becomes dollars per share and dollars moved", () => {
  const trade = fillToTrade({ side: "buy", usdcAmount: 5_000_000n, tokenAmount: 4_000_000n, recordedAt: "2026-01-01T00:00:00Z" }, "gap", 6, 8);
  assert.ok(trade);
  assert.equal(trade.usd, 5);
  assert.equal(trade.priceUsd, 5 / 0.04);
  assert.equal(fillToTrade({ side: "sell", usdcAmount: 1n, tokenAmount: 0n, recordedAt: "2026-01-01T00:00:00Z" }, "gap", 6, 8), null);
});

test("a trade snaps to the last bar on or before its date", () => {
  const dates = ["2026-01-02", "2026-01-05"];
  assert.equal(snapToBar("2026-01-03", dates), "2026-01-02");
  assert.equal(snapToBar("2026-01-05", dates), "2026-01-05");
  assert.equal(snapToBar("2026-01-01", dates), null);
  assert.equal(tradeDate(Date.parse("2026-01-03T23:59:00Z") / 1000), "2026-01-03");
});

test("gap shows in percent", () => {
  assert.equal(gapPercent(150), "1.50%");
  assert.equal(gapPercent(null), null);
});
