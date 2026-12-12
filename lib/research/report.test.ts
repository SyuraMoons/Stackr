import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { loadConfig } from "../config.ts";
import { llmConfig, researchReport } from "./report.ts";
import { companyFacts } from "./testing.ts";

const path = join(mkdtempSync(join(tmpdir(), "stackr-report-")), "test.sqlite");
// The fixture's latest quarter was filed on 2025-08-26, so a mid-September "now" has fresh filings.
const NOW = Date.parse("2025-09-15T15:00:00Z");

function bars() {
  const out = [];
  const start = Date.parse("2024-08-01T00:00:00Z");
  for (let i = 0; i < 420; i += 1) {
    const day = new Date(start + i * 86_400_000);
    if (day.getUTCDay() === 0 || day.getUTCDay() === 6) continue;
    const close = 100 + i * 0.3 + (i % 5);
    out.push({ date: `${day.toISOString().slice(0, 10)}T00:00:00.000Z`, adjOpen: close, adjHigh: close + 1, adjLow: close - 1, adjClose: close, adjVolume: 1_000_000 + (i % 7) * 1000 });
  }
  return out.filter((bar) => bar.date.slice(0, 10) < "2025-09-13");
}

const fetchStub = (async (url: string) => {
  const u = String(url);
  if (u.includes("companyfacts")) return new Response(JSON.stringify(companyFacts()), { status: 200 });
  if (u.includes("/submissions/")) return new Response(JSON.stringify({ filings: { recent: { accessionNumber: [], filingDate: [], form: [], primaryDocument: [], items: [] } } }), { status: 200 });
  if (u.includes("tiingo")) return new Response(JSON.stringify(bars()), { status: 200 });
  throw new Error(`unexpected request ${u}`);
}) as unknown as typeof fetch;

const config = loadConfig({ NODE_ENV: "test", DATABASE_PATH: path, SEC_USER_AGENT: "Test Project contact@example.test", TIINGO_API_KEY: "k" });

test("a name is scored from SEC facts and candles, with sentiment known when there is simply nothing to classify", async () => {
  const report = await researchReport("NVDAc", config, { fetch: fetchStub, now: () => NOW });
  assert.equal(report.symbol, "NVDAc");
  assert.equal(report.ticker, "NVDA");
  assert.equal(report.ss, 50);
  assert.equal(report.asOf, "2025-09-12");
  assert.equal(report.inputs.fundamentals.periodEnd, "2025-07-27");
  assert.equal(report.inputs.technicals?.sma200 !== null, true);
  assert.ok(report.fcs > 0 && report.tcs > 0);
  assert.equal(report.gates.find((gate) => gate.id === "filings_fresh")?.passed, true);
  assert.equal(report.gates.find((gate) => gate.id === "revenue_growth")?.passed, true);
  assert.ok(report.filingIds.length > 0);
});

test("scoring the same inputs twice gives the same numbers", async () => {
  const a = await researchReport("NVDAc", config, { fetch: fetchStub, now: () => NOW });
  const b = await researchReport("NVDAc", config, { fetch: fetchStub, now: () => NOW });
  assert.equal(a.ids, b.ids);
  assert.deepEqual(a.gates, b.gates);
});

test("a name with no registered company is an error, not a guess", async () => {
  await assert.rejects(researchReport("ZZZc", config, { fetch: fetchStub, now: () => NOW }), /No company is registered/);
});

test("with no SEC User-Agent and nothing cached, it throws and does not score", async () => {
  // TSLA's facts were never fetched in this file, so the cache cannot answer for them.
  const noAgent = loadConfig({ NODE_ENV: "test", DATABASE_PATH: path, TIINGO_API_KEY: "k" });
  await assert.rejects(researchReport("TSLAc", noAgent, { fetch: fetchStub, now: () => NOW }), /SEC_USER_AGENT/);
});

test("Bankr serves the model calls when its key is set, and OpenRouter otherwise", () => {
  const base = loadConfig({ NODE_ENV: "test", DATABASE_PATH: path });
  const bankr = llmConfig({ ...base, bankrApiKey: "bk_x", openrouterApiKey: "or_x" });
  assert.equal(bankr.provider, "bankr");
  assert.equal(bankr.baseUrl, "https://llm.bankr.bot/v1/chat/completions");
  assert.equal(bankr.model, "claude-haiku-5.5");
  assert.equal(bankr.fallback?.provider, "openrouter");
  assert.equal(llmConfig({ ...base, bankrApiKey: "bk_x", openrouterApiKey: null }).fallback, undefined);
  const router = llmConfig({ ...base, bankrApiKey: null, openrouterApiKey: "or_x" });
  assert.equal(router.provider, "openrouter");
  assert.equal(router.baseUrl, undefined);
});
