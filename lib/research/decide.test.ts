import assert from "node:assert/strict";
import test from "node:test";
import { decideResearch, hasPosition, type ExecutionContext } from "./decide.ts";
import { eventFixture, reportFixture } from "./testing.ts";

const cap = 25_000_000n; // 25 USDC
const base = (over: Partial<ExecutionContext> = {}, holdings: Partial<ExecutionContext["holdings"]> = {}): ExecutionContext => ({
  published: 100,
  pool: 100,
  feedFresh: true,
  pausedFeatures: [],
  holdings: { usdcRaw: 100_000_000n, tokenRaw: 0n, tokenDecimals: 8, capUsdc: cap, ...holdings },
  ...over,
});
const good = () => reportFixture({ events: [eventFixture()] });

test("a passing report with no position buys, sized to the cap", () => {
  const decision = decideResearch(good(), base());
  assert.equal(decision.final, "buy");
  assert.equal(decision.proposed, "buy");
  assert.equal(decision.amountIn, cap);
});

test("a buy is sized down to the USDC the wallet holds", () => {
  const decision = decideResearch(good(), base({}, { usdcRaw: 10_000_000n }));
  assert.equal(decision.amountIn, 10_000_000n);
});

test("a failed gate waits and says which one", () => {
  const decision = decideResearch(reportFixture({ fundamentals: { revenueGrowth: -0.1 }, events: [eventFixture()] }), base());
  assert.equal(decision.final, "wait");
  assert.equal(decision.proposed, "wait");
  assert.match(decision.reason, /Revenue growth above 0/);
});

test("a model score of +2 cannot rescue a failed mandatory gate", () => {
  const bullish = eventFixture({ score: 2, specificity: 1, filedAt: "2026-05-20" });
  const decision = decideResearch(reportFixture({ fundamentals: { ocfQuarter: -5 }, events: [bullish] }), base());
  assert.equal(decision.final, "wait");
});

test("unknown sentiment blocks a new buy", () => {
  const decision = decideResearch(reportFixture({ sentimentSearchOk: false }), base());
  assert.equal(decision.final, "wait");
  assert.match(decision.reason, /Sentiment known/);
});

test("an unresolved adverse event blocks a new buy", () => {
  const adverse = eventFixture({ adverse: true, eventKey: "sec-subpoena", score: -2 });
  const decision = decideResearch(reportFixture({ events: [], openEvents: [adverse] }), base());
  assert.equal(decision.final, "wait");
});

test("more than 2% over the published value waits with the refused buy kept as the proposal", () => {
  const decision = decideResearch(good(), base({ pool: 103 }));
  assert.equal(decision.final, "wait");
  assert.equal(decision.proposed, "buy");
  assert.match(decision.reason, /excessive premium/);
});

test("exactly 2% over still buys, and any discount does not block", () => {
  assert.equal(decideResearch(good(), base({ pool: 102 })).final, "buy");
  assert.equal(decideResearch(good(), base({ pool: 90 })).final, "buy");
});

test("a stale feed, a missing pool price, or a paused token waits", () => {
  assert.match(decideResearch(good(), base({ feedFresh: false })).reason, /stale published value/);
  assert.match(decideResearch(good(), base({ pool: null })).reason, /no pool price/);
  assert.match(decideResearch(good(), base({ pausedFeatures: ["transfer"] })).reason, /paused/);
});

test("a wallet with too little USDC waits", () => {
  const decision = decideResearch(good(), base({}, { usdcRaw: 500_000n }));
  assert.equal(decision.final, "wait");
  assert.equal(decision.proposed, "buy");
});

test("with a position open it never buys again", () => {
  const holding = { tokenRaw: 100_000_000n }; // 1 token at 8 decimals, worth 100 USDC
  const decision = decideResearch(good(), base({}, holding));
  assert.equal(decision.final, "wait");
  assert.match(decision.reason, /Holding/);
});

test("close back under SMA20 sells, even when every other score is strong", () => {
  const report = reportFixture({ technicals: { close: 100, sma20: 105 }, events: [eventFixture()] });
  const decision = decideResearch(report, base({}, { tokenRaw: 100_000_000n }));
  assert.equal(decision.final, "sell");
  assert.ok(decision.amountIn !== null && decision.amountIn > 0n);
});

test("the exit waits when the pool is more than 2% under the published value, and the position stays open", () => {
  const report = reportFixture({ technicals: { close: 100, sma20: 105 } });
  const decision = decideResearch(report, base({ pool: 97 }, { tokenRaw: 100_000_000n }));
  assert.equal(decision.final, "wait");
  assert.equal(decision.proposed, "sell");
  assert.match(decision.reason, /excessive discount/);
  assert.match(decision.reason, /position stays open/);
});

test("selling into a premium is allowed", () => {
  const report = reportFixture({ technicals: { close: 100, sma20: 105 } });
  assert.equal(decideResearch(report, base({ pool: 110 }, { tokenRaw: 100_000_000n })).final, "sell");
});

test("a weak fundamental score alone does not liquidate", () => {
  const report = reportFixture({ fundamentals: { revenueGrowth: -0.2, ocfQuarter: -1 }, events: [eventFixture()] });
  assert.equal(report.exitSignal, false);
  assert.equal(decideResearch(report, base({}, { tokenRaw: 100_000_000n })).final, "wait");
});

test("an unresolved adverse event while holding is a thesis break and sells", () => {
  const adverse = eventFixture({ adverse: true, eventKey: "restatement", score: -2 });
  const report = reportFixture({ events: [], openEvents: [adverse] });
  assert.equal(decideResearch(report, base({}, { tokenRaw: 100_000_000n })).final, "sell");
});

test("dust is not a position", () => {
  assert.equal(hasPosition(base({}, { tokenRaw: 1n }).holdings, 100), false);
  assert.equal(hasPosition(base({}, { tokenRaw: 100_000_000n }).holdings, 100), true);
  assert.equal(hasPosition(base().holdings, 100), false);
});
