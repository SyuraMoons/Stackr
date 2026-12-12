import assert from "node:assert/strict";
import test from "node:test";
import { matchesFilter, matchesQuery, pageWindow, sortRows } from "./board.ts";
import type { ListedStock } from "./listing.ts";

const row = (symbol: string, extra: Partial<ListedStock> = {}): ListedStock => ({
  symbol, name: `${symbol} Inc.`, iconUrl: null, contract: null, isin: null, supply: null, firstMint: null, published: null, publishedAt: null, ...extra,
});

test("filters by minted, priced and traded", () => {
  const traded = new Set(["nvdac"]);
  assert.equal(matchesFilter(row("A", { supply: 5 }), "minted", traded), true);
  assert.equal(matchesFilter(row("A"), "minted", traded), false);
  assert.equal(matchesFilter(row("A", { published: 1 }), "priced", traded), true);
  assert.equal(matchesFilter(row("NVDAc"), "traded", traded), true);
  assert.equal(matchesFilter(row("A"), "all", traded), true);
});

test("search needs every word and reads symbol, name and ISIN", () => {
  const nvda = row("NVDAc", { name: "NVIDIA Corporation", isin: "US67066G1040" });
  assert.equal(matchesQuery(nvda, "nvidia corp"), true);
  assert.equal(matchesQuery(nvda, "us67066"), true);
  assert.equal(matchesQuery(nvda, "nvidia tesla"), false);
  assert.equal(matchesQuery(nvda, "   "), true);
});

test("sorting puts missing values last in both directions and breaks ties by symbol", () => {
  const rows = [row("B", { supply: 5 }), row("A"), row("C", { supply: 9 }), row("D", { supply: 5 })];
  assert.deepEqual(sortRows(rows, { key: "supply", dir: "desc" }).map((r) => r.symbol), ["C", "B", "D", "A"]);
  assert.deepEqual(sortRows(rows, { key: "supply", dir: "asc" }).map((r) => r.symbol), ["B", "D", "C", "A"]);
  assert.deepEqual(sortRows(rows, { key: "symbol", dir: "desc" }).map((r) => r.symbol), ["D", "C", "B", "A"]);
});

test("sorts by first mint date, newest first", () => {
  const rows = [row("A", { firstMint: "2026-01-01T00:00:00Z" }), row("B"), row("C", { firstMint: "2026-06-01T00:00:00Z" })];
  assert.deepEqual(sortRows(rows, { key: "firstMint", dir: "desc" }).map((r) => r.symbol), ["C", "A", "B"]);
});

test("page window keeps first, last and the neighbours", () => {
  assert.deepEqual(pageWindow(1, 5), [1, 2, 3, 4, 5]);
  assert.deepEqual(pageWindow(1, 20), [1, 2, 3, 4, 5, null, 20]);
  assert.deepEqual(pageWindow(10, 20), [1, null, 9, 10, 11, null, 20]);
  assert.deepEqual(pageWindow(20, 20), [1, null, 16, 17, 18, 19, 20]);
});
