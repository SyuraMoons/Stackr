import { NextResponse } from "next/server";
import { generateSiweNonce } from "viem/siwe";
import { loadConfig } from "@/lib/config";
import { cookieOptions, NONCE_COOKIE, NONCE_TTL_SECONDS, requireSecret, signNonce } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET() {
  const secret = loadConfig().sessionSecret;
  try {
    requireSecret(secret);
  } catch {
    return NextResponse.json({ error: "Sign-in is not configured on this server." }, { status: 503 });
  }
  const nonce = generateSiweNonce();
  const response = NextResponse.json({ nonce });
  response.cookies.set(NONCE_COOKIE, signNonce(nonce, secret as string), cookieOptions(NONCE_TTL_SECONDS));
  response.headers.set("Cache-Control", "no-store");
  return response;
}
