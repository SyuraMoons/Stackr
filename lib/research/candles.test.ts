import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { candlesFor } from "../db.ts";
import { completedSessions, loadCandles, parseTiingo } from "./candles.ts";

const path = join(mkdtempSync(join(tmpdir(), "stackr-candles-")), "test.sqlite");

const bar = (date: string, close: number) => ({
  date: `${date}T00:00:00.000Z`,
  adjOpen: close,
  adjHigh: close + 1,
  adjLow: close - 1,
  adjClose: close,
  adjVolume: 1000,
});

function fetchOf(responses: unknown[][], urls: string[] = []): typeof fetch {
  let call = 0;
  return (async (url: string) => {
    urls.push(String(url));
    return new Response(JSON.stringify(responses[Math.min(call++, responses.length - 1)]), { status: 200 });
  }) as unknown as typeof fetch;
}

test("Tiingo bars become split-adjusted candles, sorted, with bad rows skipped", () => {
  const rows = parseTiingo([bar("2026-05-19", 110), bar("2026-05-18", 108), { date: "2026-05-17T00:00:00.000Z", adjClose: 1 }]);
  assert.deepEqual(rows.map((row) => row.date), ["2026-05-18", "2026-05-19"]);
  assert.equal(rows[1].close, 110);
  assert.throws(() => parseTiingo({ detail: "bad token" }));
});

test("a session counts only after the close print: not at 11:00 New York, yes at 17:00", () => {
  const candles = parseTiingo([bar("2026-05-19", 1), bar("2026-05-20", 2), bar("2026-05-21", 3)]);
  assert.deepEqual(completedSessions(candles, new Date("2026-05-20T15:00:00Z")).map((c) => c.date), ["2026-05-19"]);
  assert.deepEqual(completedSessions(candles, new Date("2026-05-20T21:00:00Z")).map((c) => c.date), ["2026-05-19", "2026-05-20"]);
});

test("with no key and nothing stored it throws instead of scoring on nothing", async () => {
  await assert.rejects(loadCandles("NONE", "NONE", { databasePath: path, apiKey: null }), /TIINGO_API_KEY/);
});

test("the first load fetches the history, the key goes in a header and not the URL", async () => {
  const urls: string[] = [];
  const headers: string[] = [];
  const fetchStub = (async (url: string, init: { headers: Record<string, string> }) => {
    urls.push(String(url));
    headers.push(init.headers.Authorization);
    return new Response(JSON.stringify([bar("2026-05-18", 108), bar("2026-05-19", 110)]), { status: 200 });
  }) as unknown as typeof fetch;
  const candles = await loadCandles("AAA", "AAA", { databasePath: path, apiKey: "secret", fetch: fetchStub, now: () => new Date("2026-05-20T15:00:00Z") });
  assert.deepEqual(candles.map((c) => c.close), [108, 110]);
  assert.equal(urls.length, 1);
  assert.ok(!urls[0].includes("secret"));
  assert.equal(headers[0], "Token secret");
});

test("a later load adds only the new days when the overlap agrees", async () => {
  const urls: string[] = [];
  const fetchStub = fetchOf([[bar("2026-05-19", 110), bar("2026-05-20", 112)]], urls);
  const candles = await loadCandles("AAA", "AAA", { databasePath: path, apiKey: "k", fetch: fetchStub, now: () => new Date("2026-05-21T21:00:00Z") });
  assert.deepEqual(candles.map((c) => c.close), [108, 110, 112]);
  assert.equal(urls.length, 1, "no full refetch");
  assert.match(urls[0], /startDate=2026-05-12/);
});

test("when the overlap was restated by a split, the stored history is replaced, not patched", async () => {
  // The new overlap says 2026-05-19 closed at 55, half of the stored 110: a 2-for-1 split restated the past.
  const urls: string[] = [];
  const fetchStub = fetchOf(
    [
      [bar("2026-05-19", 55), bar("2026-05-20", 56), bar("2026-05-21", 57)],
      [bar("2026-05-18", 54), bar("2026-05-19", 55), bar("2026-05-20", 56), bar("2026-05-21", 57)],
    ],
    urls,
  );
  await loadCandles("AAA", "AAA", { databasePath: path, apiKey: "k", fetch: fetchStub, now: () => new Date("2026-05-23T12:00:00Z") });
  assert.equal(urls.length, 2, "one overlap fetch, then a full one");
  assert.deepEqual(candlesFor(path, "AAA").map((c) => c.close), [54, 55, 56, 57]);
});

test("an HTTP error throws", async () => {
  const bad = (async () => new Response("no", { status: 403 })) as unknown as typeof fetch;
  await assert.rejects(loadCandles("BBB", "BBB", { databasePath: path, apiKey: "k", fetch: bad }), /403/);
});
