import assert from "node:assert/strict";
import test from "node:test";
import { agentStatus, findAgent, statusWord, summarizeBook } from "./agents.ts";
import type { DecisionRow } from "./types.ts";

function row(id: number, kind: DecisionRow["kind"], recordedAt: string): DecisionRow {
  return {
    id,
    recordedAt,
    symbol: "NVDAc",
    published: null,
    pool: null,
    gapBps: null,
    kind,
    reason: "",
    txHash: null,
  };
}

test("an empty book summarizes to zeros and no last row", () => {
  assert.deepEqual(summarizeBook([]), { total: 0, buy: 0, sell: 0, refuse: 0, wait: 0, last: null });
});

test("counts each kind and finds the latest row", () => {
  const rows = [
    row(1, "buy", "2026-01-01T00:00:00Z"),
    row(2, "refuse", "2026-01-03T00:00:00Z"),
    row(3, "sell", "2026-01-02T00:00:00Z"),
    row(4, "refuse", "2026-01-01T12:00:00Z"),
    row(5, "wait", "2026-01-01T13:00:00Z"),
  ];
  const summary = summarizeBook(rows);
  assert.equal(summary.total, 5);
  assert.equal(summary.wait, 1);
  assert.equal(summary.buy, 1);
  assert.equal(summary.sell, 1);
  assert.equal(summary.refuse, 2);
  assert.equal(summary.last?.id, 2);
});

test("status follows the pool reader, for both agents", () => {
  assert.equal(statusWord(agentStatus("gap", false)), "Live");
  assert.equal(statusWord(agentStatus("gap", true)), "Pool not wired");
  assert.equal(statusWord(agentStatus("research", false)), "Live");
  assert.equal(statusWord(agentStatus("research", true)), "Pool not wired");
});

test("finds an agent by id and rejects unknown ids", () => {
  assert.equal(findAgent("GAP")?.id, "gap");
  assert.equal(findAgent("nope"), null);
});
