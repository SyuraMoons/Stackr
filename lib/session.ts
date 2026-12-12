import { createHmac, timingSafeEqual } from "node:crypto";

/** Server only. The browser never sees the secret, and the cookie is HttpOnly. */
export const SESSION_COOKIE = "stackr_session";
/**
 * Per network, so signing in on the mainnet and testnet servers at once (both on 127.0.0.1) cannot swap nonces.
 * The session cookie is shared on purpose: it only names the signed-in Base address, so switching modes keeps you signed in.
 */
export const NONCE_COOKIE = process.env.NETWORK === "base-sepolia" ? "stackr_nonce_sepolia" : "stackr_nonce";

export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
export const NONCE_TTL_SECONDS = 5 * 60;

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const MIN_SECRET_LENGTH = 32;

export function requireSecret(secret: string | null | undefined): string {
  if (!secret || secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`SESSION_SECRET must be set to at least ${MIN_SECRET_LENGTH} characters.`);
  }
  return secret;
}

function sign(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

function pack(body: Record<string, unknown>, secret: string): string {
  const payload = Buffer.from(JSON.stringify(body)).toString("base64url");
  return `${payload}.${sign(payload, secret)}`;
}

/** The payload of a signed value, or null when the signature, shape, or expiry is wrong. */
function unpack(value: string | undefined, secret: string, now: number): Record<string, unknown> | null {
  if (!value) return null;
  const parts = value.split(".");
  if (parts.length !== 2) return null;
  const [payload, signature] = parts as [string, string];

  const expected = Buffer.from(sign(payload, secret));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;

  let body: unknown;
  try {
    body = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (typeof body !== "object" || body === null) return null;
  const exp = (body as { exp?: unknown }).exp;
  if (typeof exp !== "number" || exp <= Math.floor(now / 1000)) return null;
  return body as Record<string, unknown>;
}

export function signSession(address: string, secret: string, now = Date.now()): string {
  return pack({ address: address.toLowerCase(), exp: Math.floor(now / 1000) + SESSION_TTL_SECONDS }, secret);
}

/** The signed-in address (lowercase), or null. */
export function readSession(value: string | undefined, secret: string, now = Date.now()): string | null {
  const body = unpack(value, secret, now);
  const address = body?.address;
  if (typeof address !== "string" || !ADDRESS.test(address)) return null;
  return address.toLowerCase();
}

export function signNonce(nonce: string, secret: string, now = Date.now()): string {
  return pack({ nonce, exp: Math.floor(now / 1000) + NONCE_TTL_SECONDS }, secret);
}

export function readNonce(value: string | undefined, secret: string, now = Date.now()): string | null {
  const nonce = unpack(value, secret, now)?.nonce;
  return typeof nonce === "string" && nonce.length > 0 ? nonce : null;
}

export function cookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge,
  };
}
