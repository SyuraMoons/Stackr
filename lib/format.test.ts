import assert from "node:assert/strict";
import test from "node:test";
import {
  decisionWord,
  formatGap,
  formatPrice,
  formatTime,
  listNames,
  gapProgress,
  gapStatus,
  formatPriceShort,
  countdown,
  publishedIsStale,
  formatAmount,
  truncateAddress,
  truncateHash,
  txUrl,
  formatPercent,
  formatScore,
  formatUsd,
  formatSupply,
  formatDay,
} from "./format.ts";

test("joins a watchlist in sentence form", () => {
  assert.equal(listNames(["NVDAc", "TSLAc", "AAPLc"]), "NVDAc, TSLAc, and AAPLc");
  assert.equal(listNames(["NVDAc"]), "NVDAc");
});

test("formats a timestamp in UTC", () => {
  assert.equal(formatTime("2026-12-04T15:07:00.000Z"), "2026-12-04 15:07 UTC");
});

test("keeps the stored price precision", () => {
  assert.equal(formatPrice(187), "187");
  assert.equal(formatPrice(187.5), "187.5");
  assert.equal(formatPrice(187.125), "187.125");
  assert.equal(formatPrice(null), null);
});

test("writes a signed gap with a minus sign and a unit", () => {
  assert.equal(formatGap(-124), "\u2212124 bps");
  assert.equal(formatGap(48), "+48 bps");
  assert.equal(formatGap(0), "0 bps");
  assert.equal(formatGap(null), null);
});

test("names decisions in sentence case", () => {
  assert.equal(decisionWord("buy"), "Buy");
  assert.equal(decisionWord("sell"), "Sell");
  assert.equal(decisionWord("refuse"), "Refuse");
  assert.equal(decisionWord("wait"), "Wait");
});

test("stale is a published value the worker marked stale", () => {
  assert.equal(publishedIsStale(100, "stale published value"), true);
  assert.equal(publishedIsStale(null, "stale published value"), false);
  assert.equal(publishedIsStale(100, "gap is inside the cost"), false);
});

test("formats a token amount without trailing zeros", () => {
  assert.equal(formatAmount("1.500000"), "1.5");
  assert.equal(formatAmount("0.000001"), "0.000001");
  assert.equal(formatAmount("0.000000"), "0");
  assert.equal(formatAmount("1234.500000"), "1,234.5");
  assert.equal(formatAmount("nope"), null);
});

test("truncates an address in the middle", () => {
  assert.equal(truncateAddress("0x1111111111111111111111111111111111111111"), "0x1111…1111");
});

test("links a real transaction hash and truncates the visible text", () => {
  const hash = `0x${"ab".repeat(32)}`;
  assert.equal(truncateHash(hash), "0xabab…abab");
  assert.equal(txUrl(hash), `https://basescan.org/tx/${hash}`);
  assert.equal(txUrl("not-a-hash"), null);
});

test("gap progress is capped and ignores direction", () => {
  assert.equal(gapProgress(38, 100), 0.38);
  assert.equal(gapProgress(-50, 100), 0.5);
  assert.equal(gapProgress(400, 100), 1);
  assert.equal(gapProgress(null, 100), null);
});

test("gap status is a word", () => {
  const base = { published: 100, pool: 101, gapBps: 38, reason: "" };
  assert.equal(gapStatus(null, 100), "No reading");
  assert.equal(gapStatus(base, 100), "Below threshold");
  assert.equal(gapStatus({ ...base, gapBps: -120 }, 100), "Above threshold");
  assert.equal(gapStatus({ ...base, pool: null, gapBps: null }, 100), "No pool price");
  assert.equal(gapStatus({ ...base, reason: "stale published value" }, 100), "Stale");
});

test("short price keeps 2 to 4 decimals", () => {
  assert.equal(formatPriceShort(133.3680424), "133.368");
  assert.equal(formatPriceShort(5), "5.00");
  assert.equal(formatPriceShort(null), null);
});

test("countdown reads mm:ss and is null once due", () => {
  const last = "2026-01-01T00:00:00Z";
  const at = new Date("2026-01-01T00:01:00Z").getTime();
  assert.equal(countdown(last, 300_000, at), "4:00");
  assert.equal(countdown(last, 300_000, at + 300_000), null);
  assert.equal(countdown(null, 300_000, at), null);
});

test("a transaction link follows the network, and a bad hash has none", () => {
  const hash = `0x${"cd".repeat(32)}`;
  assert.equal(txUrl(hash, "base-sepolia"), `https://sepolia.basescan.org/tx/${hash}`);
  assert.equal(txUrl(hash, "unknown-chain"), `https://basescan.org/tx/${hash}`);
});

test("scores, percents and dollars say unknown instead of zero", () => {
  assert.equal(formatScore(63.44), "63.4");
  assert.equal(formatScore(null), "Unknown");
  assert.equal(formatPercent(0.812), "81.2%");
  assert.equal(formatPercent(-0.05), "\u22125.0%");
  assert.equal(formatPercent(null), null);
  assert.equal(formatUsd(1234.5), "$1,234.50");
  assert.equal(formatUsd(-3.2), "\u2212$3.20");
  assert.equal(formatUsd(null), null);
});

test("formats a token supply", () => {
  assert.equal(formatSupply(107894.06), "107.9K");
  assert.equal(formatSupply(6637.25), "6,637");
  assert.equal(formatSupply(1_200_000), "1.2M");
  assert.equal(formatSupply(null), null);
  assert.equal(formatSupply(0), null);
});

test("formats a mint day in UTC", () => {
  assert.equal(formatDay("2026-08-12T12:40:59Z"), "2026-08-12");
  assert.equal(formatDay(null), null);
  assert.equal(formatDay("nope"), null);
});
