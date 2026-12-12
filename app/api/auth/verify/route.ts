import { NextResponse } from "next/server";
import { createPublicClient, getAddress, http, isHex } from "viem";
import { base } from "viem/chains";
import { parseSiweMessage } from "viem/siwe";
import { loadConfig } from "@/lib/config";
import { BASE_CHAIN_ID } from "@/lib/base";
import { sameOrigin } from "@/lib/origin";
import {
  cookieOptions,
  NONCE_COOKIE,
  readNonce,
  requireSecret,
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  signSession,
} from "@/lib/session";

export const dynamic = "force-dynamic";

const MAX_MESSAGE_AGE_MS = 5 * 60 * 1000;

function fail(status: number, error: string) {
  const response = NextResponse.json({ error }, { status });
  // The nonce is single use, even when the attempt fails.
  response.cookies.set(NONCE_COOKIE, "", cookieOptions(0));
  return response;
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return fail(403, "Request did not come from this site.");

  const config = loadConfig();
  let secret: string;
  try {
    secret = requireSecret(config.sessionSecret);
  } catch {
    return fail(503, "Sign-in is not configured on this server.");
  }

  let body: { message?: unknown; signature?: unknown };
  try {
    body = await request.json();
  } catch {
    return fail(400, "Body must be JSON.");
  }
  const { message, signature } = body;
  if (typeof message !== "string" || message.length > 2000 || typeof signature !== "string" || !isHex(signature)) {
    return fail(400, "A message and a signature are required.");
  }

  const cookieHeader = request.headers.get("cookie") ?? "";
  const nonceCookie = cookieHeader
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${NONCE_COOKIE}=`))
    ?.slice(NONCE_COOKIE.length + 1);
  const nonce = readNonce(nonceCookie, secret);
  if (!nonce) return fail(401, "The sign-in request expired. Try again.");

  const parsed = parseSiweMessage(message);
  const host = request.headers.get("host");
  if (!parsed.address || !parsed.issuedAt || parsed.domain !== host) return fail(401, "Sign-in message is not valid for this site.");
  if (parsed.chainId !== BASE_CHAIN_ID) return fail(401, "Sign-in must be on Base.");
  if (Date.now() - parsed.issuedAt.getTime() > MAX_MESSAGE_AGE_MS || parsed.issuedAt.getTime() > Date.now() + 60_000) {
    return fail(401, "Sign-in message is out of date. Try again.");
  }

  const client = createPublicClient({ chain: base, transport: http(config.rpcUrl) });
  let valid = false;
  try {
    // Checks domain, nonce, and expiry, then the signature itself, including smart-wallet signatures.
    valid = await client.verifySiweMessage({
      message,
      signature,
      domain: host ?? undefined,
      nonce,
    });
  } catch {
    valid = false;
  }
  if (!valid) return fail(401, "The signature did not check out.");

  const address = getAddress(parsed.address);
  const response = NextResponse.json({ address });
  response.cookies.set(SESSION_COOKIE, signSession(address, secret), cookieOptions(SESSION_TTL_SECONDS));
  response.cookies.set(NONCE_COOKIE, "", cookieOptions(0));
  response.headers.set("Cache-Control", "no-store");
  return response;
}
