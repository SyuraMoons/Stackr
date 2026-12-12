import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { loadSentiment } from "./events.ts";

const path = join(mkdtempSync(join(tmpdir(), "stackr-events-")), "test.sqlite");
const NOW = Date.parse("2026-05-20T12:00:00Z");

type Filing = { accession: string; date: string; form: string; items: string };

function world(filings: Filing[], classify: (callIndex: number, prompt: string) => Record<string, unknown> | "fail") {
  const calls = { llm: 0, docs: 0, submissions: 0 };
  const fetchStub = (async (url: string, init?: { body?: string }) => {
    const u = String(url);
    if (u.includes("/submissions/")) {
      calls.submissions += 1;
      return new Response(
        JSON.stringify({
          filings: {
            recent: {
              accessionNumber: filings.map((f) => f.accession),
              filingDate: filings.map((f) => f.date),
              form: filings.map((f) => f.form),
              primaryDocument: filings.map((f) => `${f.accession}.htm`),
              items: filings.map((f) => f.items),
            },
          },
        }),
        { status: 200 },
      );
    }
    if (u.includes("openrouter")) {
      calls.llm += 1;
      const prompt = JSON.parse(init?.body ?? "{}").messages?.[1]?.content ?? "";
      const out = classify(calls.llm, prompt);
      if (out === "fail") return new Response("boom", { status: 500 });
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) } }] }), { status: 200 });
    }
    calls.docs += 1;
    return new Response(`<html><body>Item text for ${u}</body></html>`, { status: 200 });
  }) as unknown as typeof fetch;
  return {
    calls,
    deps: {
      databasePath: path,
      nowMs: NOW,
      edgar: { databasePath: path, userAgent: "Test Project contact@example.test", fetch: fetchStub, now: () => NOW },
      llm: { apiKey: "k", model: "test/model", fetch: fetchStub },
    },
  };
}

const answer = (over: Record<string, unknown> = {}) => ({ event_key: "q1-earnings", score: 1, specificity: 0.9, adverse: false, resolves: [], summary: "Beat guidance.", ...over });

test("a new 8-K is classified once and stored, and a second run reuses it", async () => {
  const w = world([{ accession: "0001-26-000001", date: "2026-05-18", form: "8-K", items: "2.02,9.01" }], () => answer());
  const first = await loadSentiment("AAA", "1000001", w.deps);
  assert.equal(first.searchOk, true);
  assert.equal(first.events.length, 1);
  assert.equal(first.events[0].eventKey, "q1-earnings");
  assert.equal(w.calls.llm, 1);
  const second = await loadSentiment("AAA", "1000001", w.deps);
  assert.equal(second.events.length, 1);
  assert.equal(w.calls.llm, 1, "no second model call for the same filing");
});

test("no 8-K in the window needs no model at all, and sentiment is known", async () => {
  const w = world([{ accession: "0001-26-000002", date: "2026-02-01", form: "10-Q", items: "" }], () => "fail");
  const result = await loadSentiment("BBB", "1000002", w.deps);
  assert.equal(result.searchOk, true);
  assert.deepEqual(result.events, []);
  assert.equal(w.calls.llm, 0);
});

test("a failing model makes sentiment unknown instead of throwing", async () => {
  const w = world([{ accession: "0001-26-000003", date: "2026-05-19", form: "8-K", items: "8.01" }], () => "fail");
  const result = await loadSentiment("CCC", "1000003", w.deps);
  assert.equal(result.searchOk, false);
  assert.match(result.error ?? "", /500/);
});

test("a filing older than the seven-day window is classified for the adverse check but is not in SS", async () => {
  const w = world([{ accession: "0001-26-000004", date: "2026-05-01", form: "8-K", items: "8.01" }], () => answer({ event_key: "sec-subpoena", score: -2, adverse: true, summary: "SEC subpoena." }));
  const result = await loadSentiment("DDD", "1000004", w.deps);
  assert.equal(result.searchOk, true);
  assert.equal(result.events.length, 0);
  assert.equal(result.openEvents.length, 1);
  assert.equal(result.openEvents[0].adverse, true);
});

test("a later filing that resolves an open adverse event is classified after it, and is told the open keys", async () => {
  const prompts: string[] = [];
  const w = world(
    [
      { accession: "0001-26-000006", date: "2026-05-15", form: "8-K", items: "8.01" },
      { accession: "0001-26-000005", date: "2026-05-02", form: "8-K", items: "8.01" },
    ],
    (index, prompt) => {
      prompts.push(prompt);
      return index === 1
        ? answer({ event_key: "sec-subpoena", score: -2, adverse: true, summary: "Subpoena." })
        : answer({ event_key: "subpoena-closed", score: 1, resolves: ["sec-subpoena", "invented"], summary: "Closed." });
    },
  );
  const result = await loadSentiment("EEE", "1000005", w.deps);
  assert.equal(result.searchOk, true);
  assert.match(prompts[1], /sec-subpoena/, "the second classification saw the open adverse key");
  const closed = result.openEvents.find((event) => event.eventKey === "subpoena-closed");
  assert.deepEqual(closed?.resolves, ["sec-subpoena"], "an invented key is dropped");
});

test("past the daily ceiling a new filing is not sent to the model, and sentiment is unknown", async () => {
  const w = world([{ accession: "0001-26-000099", date: "2026-05-19", form: "8-K", items: "8.01" }], () => answer());
  const result = await loadSentiment("ZZZ", "1000099", { ...w.deps, dailyLimit: 0 });
  assert.equal(result.searchOk, false);
  assert.match(result.error ?? "", /daily model call limit/);
  assert.equal(w.calls.llm, 0);
});
