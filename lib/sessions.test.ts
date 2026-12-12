import assert from "node:assert/strict";
import test from "node:test";
import { buildSessions } from "./sessions.ts";

const t = (minute: number) => `2026-12-12T10:${String(minute).padStart(2, "0")}:00.000Z`;

test("no pause means one running session", () => {
  const { sessions, sessionOf } = buildSessions([t(1), t(2), t(3)], [], false);
  assert.equal(sessions.length, 1);
  assert.deepEqual(sessions[0], { number: 1, startedAt: t(1), pausedAt: null, running: true, count: 3 });
  assert.equal(sessionOf(t(2)), 1);
});

test("pause then resume starts session 2", () => {
  const events = [
    { kind: "pause" as const, at: t(10) },
    { kind: "resume" as const, at: t(20) },
  ];
  const { sessions, sessionOf } = buildSessions([t(1), t(5), t(21), t(25)], events, false);
  assert.equal(sessions.length, 2);
  assert.deepEqual(sessions[0], { number: 1, startedAt: t(1), pausedAt: t(10), running: false, count: 2 });
  assert.deepEqual(sessions[1], { number: 2, startedAt: t(20), pausedAt: null, running: true, count: 2 });
  assert.equal(sessionOf(t(5)), 1);
  assert.equal(sessionOf(t(21)), 2);
});

test("a paused agent's newest session is not running and shows its pause", () => {
  const events = [
    { kind: "pause" as const, at: t(10) },
    { kind: "resume" as const, at: t(20) },
    { kind: "pause" as const, at: t(30) },
  ];
  const { sessions } = buildSessions([t(1), t(22)], events, true);
  assert.deepEqual(sessions[1], { number: 2, startedAt: t(20), pausedAt: t(30), running: false, count: 1 });
});

test("stretches with no decisions are skipped, so numbering stays 1, 2", () => {
  const events = [
    { kind: "pause" as const, at: t(1) },
    { kind: "resume" as const, at: t(2) },
    { kind: "pause" as const, at: t(3) },
    { kind: "resume" as const, at: t(4) },
  ];
  const { sessions, sessionOf } = buildSessions([t(5), t(6)], events, false);
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].number, 1);
  assert.equal(sessions[0].startedAt, t(4));
  assert.equal(sessionOf(t(6)), 1);
});

test("no decisions means no sessions", () => {
  assert.deepEqual(buildSessions([], [{ kind: "pause", at: t(1) }], true).sessions, []);
});
