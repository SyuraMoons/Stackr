import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { clearListingCache, fetchListing, stockIcons, summarize, trimRecord } from "./listing.ts";

beforeEach(() => clearListingCache());

const NVDA = {
  symbol: "NVDAc",
  name: "NVIDIA Corporation",
  contract_address: "0xb20000000000000000000078ee7ce2fE4908108C",
  isin: "US67066G1040",
  total_supply: 107894.06,
  first_mint_date: "2026-08-12T12:40:59Z",
  nav_price: 127.97,
  nav_price_updated_at: "2026-12-11T21:10:28Z",
  description: "long text that must not be kept",
};

function pagedFetch(pages: unknown[][], calls: string[] = []): typeof fetch {
  return (async (input: URL | string) => {
    const url = new URL(String(input));
    calls.push(url.toString());
    const index = Number(url.searchParams.get("page_token") ?? 0);
    const next = index + 1 < pages.length ? String(index + 1) : undefined;
    return new Response(JSON.stringify({ tokens: pages[index], next_page_token: next }), { status: 200 });
  }) as typeof fetch;
}

test("trims a record to the board fields and drops the description", () => {
  const row = trimRecord(NVDA);
  assert.deepEqual(Object.keys(row!).sort(), [
    "contract", "firstMint", "iconUrl", "isin", "name", "published", "publishedAt", "supply", "symbol",
  ]);
  assert.equal(row!.published, 127.97);
  assert.equal(row!.iconUrl, null);
});

test("missing or non-positive numbers become null, and a record without a symbol is skipped", () => {
  const row = trimRecord({ symbol: "XYZc", total_supply: 0, nav_price: "abc" });
  assert.equal(row!.supply, null);
  assert.equal(row!.published, null);
  assert.equal(row!.name, "XYZc");
  assert.equal(trimRecord({ name: "No symbol" }), null);
});

test("summarize counts minted, priced and traded stocks", () => {
  const rows = [trimRecord(NVDA)!, trimRecord({ symbol: "RKTc" })!, trimRecord({ symbol: "TSLAc", total_supply: 5 })!];
  assert.deepEqual(summarize(rows, ["nvdac", "AAPLc"]), { listed: 3, minted: 2, priced: 1, traded: 1 });
});

test("follows every page, drops duplicates, and stops at the last page", async () => {
  const calls: string[] = [];
  const rows = await fetchListing(0, pagedFetch([[NVDA, { symbol: "RKTc" }], [{ symbol: "RKTc" }, { symbol: "AMDc" }]], calls));
  assert.deepEqual(rows.map((row) => row.symbol), ["NVDAc", "RKTc", "AMDc"]);
  assert.equal(calls.length, 2);
});

test("a second read inside five minutes uses the cache, and a later one reads again", async () => {
  const calls: string[] = [];
  const fetcher = pagedFetch([[NVDA]], calls);
  await fetchListing(0, fetcher);
  await fetchListing(60_000, fetcher);
  assert.equal(calls.length, 1);
  await fetchListing(6 * 60_000, fetcher);
  assert.equal(calls.length, 2);
});

test("a failed read throws and is not cached", async () => {
  const failing = (async () => new Response("no", { status: 503 })) as typeof fetch;
  await assert.rejects(fetchListing(0, failing), /503/);
  const rows = await fetchListing(1, pagedFetch([[NVDA]]));
  assert.equal(rows.length, 1);
});

test("stockIcons returns only the requested symbols, matched without regard to case", async () => {
  const file = `${"a".repeat(64)}.png`;
  const withIcon = { ...NVDA, icon_url: `https://metadata.coinbase.com/equity_icons/${file}` };
  const icons = await stockIcons(["nvdac"], 1_000, 0, pagedFetch([[withIcon, { symbol: "RKTc", name: "Rocket" }]]));
  assert.deepEqual(icons, { NVDAc: { iconUrl: `/api/logo/${file}`, name: "NVIDIA Corporation" } });
});

test("stockIcons gives an empty map when the list fails", async () => {
  const failing = (async () => new Response("no", { status: 503 })) as typeof fetch;
  assert.deepEqual(await stockIcons(["NVDAc"], 1_000, 0, failing), {});
});

test("stockIcons stops waiting when the list is slow, and the slow read still fills the cache", async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  const inner = pagedFetch([[NVDA]]);
  const slow = (async (input: URL | string, init?: RequestInit) => {
    await gate;
    return inner(input, init);
  }) as typeof fetch;
  assert.deepEqual(await stockIcons(["NVDAc"], 20, 0, slow), {});
  release();
  const rows = await fetchListing(1, pagedFetch([]));
  assert.equal(rows[0].symbol, "NVDAc");
});
