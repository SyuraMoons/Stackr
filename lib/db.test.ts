import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import test from "node:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decisionsForSymbol, insertDecision, latestPerSymbol } from "./db.ts";
import type { DecisionRow } from "./types";

function row(symbol: string, reason: string): Omit<DecisionRow, "id"> {
  return {
    recordedAt: "2026-12-04T15:07:00.000Z",
    symbol,
    published: null,
    pool: null,
    gapBps: null,
    kind: "refuse",
    reason,
    txHash: null,
  };
}

test("latest row per symbol follows the watchlist and history stays newest first", () => {
  const path = join(mkdtempSync(join(tmpdir(), "stackr-")), "test.sqlite");
  insertDecision(path, row("NVDAc", "older"));
  insertDecision(path, row("TSLAc", "tesla"));
  insertDecision(path, row("NVDAc", "newer"));

  const latest = latestPerSymbol(path, ["AAPLc", "NVDAc", "TSLAc"]);
  assert.deepEqual(
    latest.map((item) => item.symbol),
    ["NVDAc", "TSLAc"],
  );
  assert.equal(latest[0]?.reason, "newer");

  const history = decisionsForSymbol(path, "NVDAc", 10);
  assert.deepEqual(
    history.map((item) => item.reason),
    ["newer", "older"],
  );
});
