/** Country headers set by the proxy in front of the app. Only trust them behind a proxy that overwrites them. */
const COUNTRY_HEADERS = ["cf-ipcountry", "x-vercel-ip-country", "fly-client-country"];
const IP_HEADERS = ["fly-client-ip", "cf-connecting-ip", "x-real-ip"];

function cleanCountry(value: string | null): string | null {
  const code = value?.trim().toUpperCase();
  // XX and T1 are Cloudflare's "unknown" and "Tor". Neither is a country.
  return code && /^[A-Z]{2}$/.test(code) && code !== "XX" && code !== "T1" ? code : null;
}

export function headerCountry(headers: Headers): string | null {
  for (const name of COUNTRY_HEADERS) {
    const code = cleanCountry(headers.get(name));
    if (code) return code;
  }
  return null;
}

export function clientIp(headers: Headers): string | null {
  for (const name of IP_HEADERS) {
    const value = headers.get(name)?.trim();
    if (value) return value;
  }
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || null;
}

export type CountryLookup = (ip: string) => string | null;

/** An offline GeoIP table, loaded on first use. No request leaves the server. */
async function geoipLookup(ip: string): Promise<string | null> {
  const geoip = (await import("geoip-lite")).default;
  return cleanCountry(geoip.lookup(ip)?.country ?? null);
}

/** The proxy's country header, else a GeoIP lookup of the client IP, else null. */
export async function countryFor(
  headers: Headers,
  lookup: (ip: string) => Promise<string | null> | string | null = geoipLookup,
): Promise<string | null> {
  const fromHeader = headerCountry(headers);
  if (fromHeader) return fromHeader;
  const ip = clientIp(headers);
  if (!ip) return null;
  try {
    return await lookup(ip);
  } catch {
    return null;
  }
}
