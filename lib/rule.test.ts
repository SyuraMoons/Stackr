import assert from "node:assert/strict";
import test from "node:test";
import { decide } from "./rule.ts";

const base = { feedFresh: true, minGapBps: 100 };

test("buys when the pool is cheap enough", () => {
  const decision = decide({ ...base, published: 100, pool: 98 });
  assert.equal(decision.kind, "buy");
  assert.equal(decision.gapBps, -200);
});

test("sells when the pool is rich enough", () => {
  const decision = decide({ ...base, published: 100, pool: 102 });
  assert.equal(decision.kind, "sell");
});

test("refuses a gap inside the cost", () => {
  const decision = decide({ ...base, published: 100, pool: 100.5 });
  assert.equal(decision.kind, "refuse");
  assert.equal(decision.reason, "gap is inside the cost");
});

test("refuses a stale or missing price", () => {
  const stale = decide({ ...base, published: 100, pool: 90, feedFresh: false });
  assert.equal(stale.kind, "refuse");
  assert.equal(stale.gapBps, -1000);
  assert.equal(decide({ ...base, published: null, pool: 90 }).kind, "refuse");
  assert.equal(decide({ ...base, published: null, pool: 90 }).gapBps, null);
});
