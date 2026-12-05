import { cookies } from "next/headers";
import { getAddress } from "viem";
import { loadConfig } from "./config";
import { readSession, requireSecret, SESSION_COOKIE } from "./session";

/**
 * The signed-in wallet (checksummed), or null. Wallet routes must take the owner from here,
 * never from the request body.
 */
export async function getSessionAddress(): Promise<string | null> {
  const secret = loadConfig().sessionSecret;
  if (!secret) return null;
  const jar = await cookies();
  const address = readSession(jar.get(SESSION_COOKIE)?.value, requireSecret(secret));
  return address ? getAddress(address) : null;
}
