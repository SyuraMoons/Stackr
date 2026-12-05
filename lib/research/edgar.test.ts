import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { htmlToText, loadCompanyFacts, paddedCik, parseFilings, recentEvents, type Filing } from "./edgar.ts";

const path = join(mkdtempSync(join(tmpdir(), "stackr-edgar-")), "test.sqlite");
const NOW = Date.parse("2026-05-20T12:00:00Z");

const filing = (over: Partial<Filing>): Filing => ({ accession: "a", filedAt: "2026-05-18", form: "8-K", primaryDocument: "x.htm", items: ["2.02"], ...over });

test("a CIK is padded to ten digits", () => {
  assert.equal(paddedCik("1045810"), "0001045810");
  assert.equal(paddedCik("CIK0001045810"), "0001045810");
});

test("the submissions list is read as parallel arrays", () => {
  const filings = parseFilings({
    filings: { recent: { accessionNumber: ["0001-26-1", "0001-26-2"], filingDate: ["2026-05-18", "2026-05-01"], form: ["8-K", "10-Q"], primaryDocument: ["a.htm", "b.htm"], items: ["2.02, 9.01", ""] } },
  });
  assert.equal(filings.length, 2);
  assert.deepEqual(filings[0].items, ["2.02", "9.01"]);
  assert.deepEqual(filings[1].items, []);
  assert.deepEqual(parseFilings({}), []);
});

test("recent events keep 8-Ks inside the window and drop exhibit-only and vote-only filings", () => {
  const filings = [
    filing({ accession: "new", filedAt: "2026-05-19" }),
    filing({ accession: "old", filedAt: "2026-03-01" }),
    filing({ accession: "exhibit", items: ["9.01"] }),
    filing({ accession: "vote", items: ["5.07", "9.01"] }),
    filing({ accession: "quarterly", form: "10-Q" }),
    filing({ accession: "amend", form: "8-K/A", filedAt: "2026-05-17", items: ["8.01"] }),
    filing({ accession: "noitems", items: [], filedAt: "2026-05-10" }),
  ];
  assert.deepEqual(recentEvents(filings, NOW, 30).map((f) => f.accession), ["new", "amend", "noitems"]);
});

test("html becomes plain text without scripts, tags, or entities", () => {
  const html = "<html><style>p{color:red}</style><body><p>Revenue&nbsp;rose&amp;fell</p><script>alert(1)</script><b>10%</b></body></html>";
  assert.equal(htmlToText(html), "Revenue rose&fell 10%");
});

test("EDGAR refuses to be called without a User-Agent, and a cached body needs no call", async () => {
  await assert.rejects(loadCompanyFacts("1045810", { databasePath: path, userAgent: null }), /SEC_USER_AGENT/);
  let calls = 0;
  const fetchStub = (async (_url: string, init: { headers: Record<string, string> }) => {
    calls += 1;
    assert.equal(init.headers["User-Agent"], "Test Project contact@example.test");
    return new Response(JSON.stringify({ facts: {} }), { status: 200 });
  }) as unknown as typeof fetch;
  const deps = { databasePath: path, userAgent: "Test Project contact@example.test", fetch: fetchStub };
  await loadCompanyFacts("1045810", deps);
  await loadCompanyFacts("1045810", deps);
  assert.equal(calls, 1, "the second read came from the cache");
});

test("an HTTP error from SEC throws", async () => {
  const bad = (async () => new Response("no", { status: 429 })) as unknown as typeof fetch;
  await assert.rejects(loadCompanyFacts("9999999", { databasePath: path, userAgent: "x", fetch: bad }), /429/);
});
