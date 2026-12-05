import assert from "node:assert/strict";
import test from "node:test";
import { BUY_IDS, BANDS, composite, fundamentalIndicators, interpolate, sentimentScore, technicalIndicators, unresolvedAdverse } from "./score.ts";
import { eventFixture, fundamentalsFixture, NOW, reportFixture, technicalsFixture } from "./testing.ts";

const near = (a: number | null, b: number, tol = 1e-9) => assert.ok(a !== null && Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

test("interpolate is linear between points and flat beyond the ends", () => {
  near(interpolate(0.05, BANDS.revenueGrowth), 45);
  assert.equal(interpolate(-1, BANDS.revenueGrowth), 0);
  assert.equal(interpolate(9, BANDS.revenueGrowth), 100);
  assert.equal(interpolate(0.1, BANDS.revenueGrowth), 60);
});

test("the fundamental and technical weights each sum to one", () => {
  near(fundamentalIndicators(fundamentalsFixture()).reduce((s, i) => s + i.weight, 0), 1);
  near(technicalIndicators(technicalsFixture()).reduce((s, i) => s + i.weight, 0), 1);
});

test("an unknown indicator counts as 50 and lowers the observed weight", () => {
  const known = composite(fundamentalIndicators(fundamentalsFixture()));
  const unknown = composite(fundamentalIndicators(fundamentalsFixture({ relativePe: null })));
  near(known.observed, 1);
  near(unknown.observed, 0.9);
  // Relative P/E of 0.8 scores 82.5 on its band. Unknown scores 50 in its place, at weight 0.1.
  const peScore = interpolate(0.8, BANDS.relativePe);
  near(unknown.score, known.score - 0.1 * (peScore - 50));
});

test("a strong, fully known name passes every gate and buys on IDS", () => {
  const report = reportFixture({ events: [eventFixture()] });
  assert.ok(report.ids >= BUY_IDS, `IDS ${report.ids}`);
  assert.deepEqual(report.gates.filter((gate) => !gate.passed), []);
  near(report.coverage, 1);
  assert.equal(report.exitSignal, false);
});

test("IDS is 0.45 FCS + 0.40 TCS + 0.15 SS", () => {
  const report = reportFixture({ events: [eventFixture({ score: 0 })] });
  near(report.ids, 0.45 * report.fcs + 0.4 * report.tcs + 0.15 * (report.ss ?? NaN), 1e-9);
  near(report.ss, 50);
});

test("negative revenue growth fails the gate however high IDS is", () => {
  const report = reportFixture({ fundamentals: { revenueGrowth: -0.01 } });
  assert.equal(report.gates.find((gate) => gate.id === "revenue_growth")?.passed, false);
});

test("a missing revenue comparison is a failed gate, not a pass", () => {
  const report = reportFixture({ fundamentals: { revenueGrowth: null } });
  assert.equal(report.gates.find((gate) => gate.id === "revenue_growth")?.passed, false);
  assert.match(report.gates.find((gate) => gate.id === "revenue_growth")?.detail ?? "", /unknown/);
});

test("negative operating cash flow fails its gate", () => {
  const report = reportFixture({ fundamentals: { ocfQuarter: -1 } });
  assert.equal(report.gates.find((gate) => gate.id === "operating_cash_flow")?.passed, false);
});

test("close under SMA20 fails the trend gates and raises the exit signal", () => {
  const report = reportFixture({ technicals: { close: 100, sma20: 105 } });
  assert.equal(report.gates.find((gate) => gate.id === "close_above_sma20")?.passed, false);
  assert.equal(report.exitSignal, true);
});

test("SMA20 under SMA50 fails its gate", () => {
  const report = reportFixture({ technicals: { sma20: 95, sma50: 100, close: 110 } });
  assert.equal(report.gates.find((gate) => gate.id === "sma20_above_sma50")?.passed, false);
});

test("a missing SMA200 is noted and does not by itself block a buy", () => {
  const report = reportFixture({ events: [eventFixture()], technicals: { sma200: null, sessions: 120 } });
  assert.match(report.notes.join(" "), /SMA200 missing/);
  assert.equal(report.gates.find((gate) => gate.id === "close_above_sma20")?.passed, true);
});

test("filings older than 150 days fail the freshness gate", () => {
  const report = reportFixture({ fundamentals: { filedAt: "2025-10-01" } });
  assert.equal(report.gates.find((gate) => gate.id === "filings_fresh")?.passed, false);
});

test("unknown sentiment fails its gate and caps coverage", () => {
  const report = reportFixture({ sentimentSearchOk: false });
  assert.equal(report.ss, null);
  assert.equal(report.gates.find((gate) => gate.id === "sentiment_known")?.passed, false);
  assert.ok(report.coverage <= 0.85 + 1e-9);
});

test("low coverage fails the coverage gate", () => {
  const report = reportFixture({
    fundamentals: { relativePe: null, currentRatio: null, debtToEquity: null, fcfMarginTtm: null },
    technicals: { rsi14: null, macd: null },
    events: [eventFixture()],
  });
  assert.equal(report.gates.find((gate) => gate.id === "coverage")?.passed, false);
});

test("no technicals at all is unknown, with no exit signal", () => {
  const report = reportFixture({ technicals: null });
  assert.equal(report.exitSignal, null);
  assert.equal(report.gates.find((gate) => gate.id === "close_above_sma20")?.passed, false);
});

test("sentiment: no event after a good search is 50, a failed search is unknown", () => {
  assert.equal(sentimentScore([], true, NOW), 50);
  assert.equal(sentimentScore([], false, NOW), null);
});

test("sentiment: one event written up twice counts once", () => {
  const first = eventFixture({ accession: "a", filedAt: "2026-05-17", score: 2 });
  const second = eventFixture({ accession: "b", filedAt: "2026-05-18", score: 2 });
  const other = eventFixture({ accession: "c", eventKey: "other", score: 0, filedAt: "2026-05-18" });
  const second_only = sentimentScore([second, other], true, NOW);
  const both = sentimentScore([first, second, other], true, NOW);
  // The later writeup replaces the first. It does not add a second vote.
  assert.equal(both, second_only);
  assert.ok(both !== null && both > 50 && both < 100);
});

test("sentiment moves 25 points per classification step", () => {
  near(sentimentScore([eventFixture({ score: 2, filedAt: "2026-05-20" })], true, NOW), 100);
  near(sentimentScore([eventFixture({ score: -2, filedAt: "2026-05-20" })], true, NOW), 0);
});

test("an adverse event blocks until a later filing resolves it", () => {
  const adverse = eventFixture({ accession: "x", eventKey: "sec-subpoena", adverse: true, filedAt: "2026-04-01", score: -2 });
  assert.equal(unresolvedAdverse([adverse]).length, 1);
  const resolver = eventFixture({ accession: "y", eventKey: "subpoena-closed", filedAt: "2026-05-01", resolves: ["sec-subpoena"] });
  assert.equal(unresolvedAdverse([adverse, resolver]).length, 0);
  const earlier = eventFixture({ accession: "z", eventKey: "old", filedAt: "2026-03-01", resolves: ["sec-subpoena"] });
  assert.equal(unresolvedAdverse([adverse, earlier]).length, 1, "a filing from before the event cannot resolve it");
  const report = reportFixture({ events: [], openEvents: [adverse] });
  assert.equal(report.gates.find((gate) => gate.id === "no_adverse_event")?.passed, false);
});

test("scoring is reproducible: the same inputs give the same report", () => {
  const a = reportFixture({ events: [eventFixture()] });
  const b = reportFixture({ events: [eventFixture()] });
  assert.deepEqual(a, b);
});
