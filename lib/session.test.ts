import assert from "node:assert/strict";
import test from "node:test";
import { readNonce, readSession, requireSecret, signNonce, signSession } from "./session.ts";

const address = "0xAAAAaaaaAAAAaaaaAAAAaaaaAAAAaaaaAAAAaaaa";
const secret = "test-secret-test-secret-test-secret-123";
const now = Date.UTC(2026, 11, 5);

test("a signed session reads back as the lowercase address", () => {
  const value = signSession(address, secret, now);
  assert.equal(readSession(value, secret, now + 1000), address.toLowerCase());
});

test("a forged, tampered, or foreign-secret session is rejected", () => {
  assert.equal(readSession(undefined, secret, now), null);
  assert.equal(readSession(address, secret, now), null);
  assert.equal(readSession("a.b", secret, now), null);

  const value = signSession(address, secret, now);
  assert.equal(readSession(value, "another-secret-another-secret-12345", now), null);

  const [payload, signature] = value.split(".") as [string, string];
  const forged = Buffer.from(
    JSON.stringify({ address: "0x1111111111111111111111111111111111111111", exp: now / 1000 + 1000 }),
  ).toString("base64url");
  assert.equal(readSession(`${forged}.${signature}`, secret, now), null);
  assert.equal(readSession(`${payload}.`, secret, now), null);
});

test("a session expires after seven days", () => {
  const value = signSession(address, secret, now);
  const eightDays = 8 * 24 * 60 * 60 * 1000;
  assert.equal(readSession(value, secret, now + eightDays), null);
});

test("a nonce cookie is not a session and expires after five minutes", () => {
  const value = signNonce("abc123", secret, now);
  assert.equal(readNonce(value, secret, now + 1000), "abc123");
  assert.equal(readNonce(value, secret, now + 6 * 60 * 1000), null);
  assert.equal(readSession(value, secret, now), null);
  assert.equal(readNonce(signSession(address, secret, now), secret, now), null);
});

test("a short or missing secret is refused", () => {
  assert.throws(() => requireSecret(undefined));
  assert.throws(() => requireSecret("short"));
  assert.equal(requireSecret(secret), secret);
});
