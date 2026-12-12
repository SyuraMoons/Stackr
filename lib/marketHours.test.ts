import assert from "node:assert/strict";
import test from "node:test";
import { feedFreshness, usSession } from "./marketHours";

const at = (iso: string) => Date.parse(iso);

test("regular session: open past the buffer, closed at 16:00", () => {
  // Monday 2026-12-14, EST (UTC-5).
  assert.equal(usSession(at("2026-12-14T14:40:00Z")).open, false); // 09:40, inside the opening buffer
  assert.equal(usSession(at("2026-12-14T14:45:00Z")).open, true); // 09:45
  assert.equal(usSession(at("2026-12-14T20:59:00Z")).open, true); // 15:59
  const after = usSession(at("2026-12-14T21:00:00Z")); // 16:00
  assert.equal(after.open, false);
  assert.match(after.reason ?? "", /after the 16:00/);
});

test("weekend and holiday are closed", () => {
  const saturday = usSession(at("2026-12-12T16:00:00Z"));
  assert.equal(saturday.open, false);
  assert.match(saturday.reason ?? "", /weekend/);
  const christmas = usSession(at("2026-12-25T16:00:00Z"));
  assert.equal(christmas.open, false);
  assert.match(christmas.reason ?? "", /holiday/);
});

test("daylight saving starts 2026-03-08: the open moves from 14:45 to 13:45 UTC", () => {
  // Friday 2026-03-06, EST.
  assert.equal(usSession(at("2026-03-06T13:50:00Z")).open, false); // 08:50 EST
  assert.equal(usSession(at("2026-03-06T14:50:00Z")).open, true); // 09:50 EST
  // Monday 2026-03-09, EDT (UTC-4).
  assert.equal(usSession(at("2026-03-09T13:50:00Z")).open, true); // 09:50 EDT
  assert.equal(usSession(at("2026-03-09T20:10:00Z")).open, false); // 16:10 EDT
});

test("daylight saving ends 2026-11-01: the open moves from 13:45 to 14:45 UTC", () => {
  // Friday 2026-10-30, EDT.
  assert.equal(usSession(at("2026-10-30T13:50:00Z")).open, true); // 09:50 EDT
  // Monday 2026-11-02, EST.
  assert.equal(usSession(at("2026-11-02T13:50:00Z")).open, false); // 08:50 EST
  assert.equal(usSession(at("2026-11-02T14:50:00Z")).open, true); // 09:50 EST
});

test("early close day shuts at 13:00", () => {
  // Friday 2026-11-27, day after Thanksgiving, EST.
  assert.equal(usSession(at("2026-11-27T17:59:00Z")).open, true); // 12:59
  const shut = usSession(at("2026-11-27T18:00:00Z")); // 13:00
  assert.equal(shut.open, false);
  assert.match(shut.reason ?? "", /after the 13:00/);
});

test("a year with no calendar fails closed", () => {
  const session = usSession(at("2028-03-06T16:00:00Z"));
  assert.equal(session.open, false);
  assert.match(session.reason ?? "", /no NYSE calendar for 2028/);
});

test("mainnet: a Friday price on Saturday is not fresh, and says why", () => {
  const result = feedFreshness({ network: "base", published: 180, updatedAt: "2026-12-11T23:14:00Z", nowMs: at("2026-12-12T09:00:00Z") });
  assert.equal(result.fresh, false);
  assert.match(result.staleReason ?? "", /outside US market hours: weekend/);
});

test("mainnet: fresh during the session, stale past 24 hours even then", () => {
  const now = at("2026-12-14T16:00:00Z");
  assert.deepEqual(feedFreshness({ network: "base", published: 180, updatedAt: "2026-12-14T15:00:00Z", nowMs: now }), { fresh: true, staleReason: null });
  const old = feedFreshness({ network: "base", published: 180, updatedAt: "2026-12-12T15:00:00Z", nowMs: now });
  assert.equal(old.fresh, false);
  assert.match(old.staleReason ?? "", /stale published value/);
  assert.equal(feedFreshness({ network: "base", published: 180, updatedAt: null, nowMs: now }).fresh, false);
});

test("testnet trades at any hour, but still needs a published value", () => {
  const weekend = feedFreshness({ network: "base-sepolia", published: 180, updatedAt: "2026-12-11T23:14:00Z", nowMs: at("2026-12-13T09:00:00Z") });
  assert.deepEqual(weekend, { fresh: true, staleReason: null });
  assert.equal(feedFreshness({ network: "base-sepolia", published: null, updatedAt: null, nowMs: 0 }).fresh, false);
});
