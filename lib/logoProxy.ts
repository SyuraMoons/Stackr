/**
 * Stock logos, served from our own origin. Coinbase hosts them on metadata.coinbase.com, which some
 * networks block (an ISP filter answers with its own certificate, so the browser shows a broken image).
 * The server fetches each logo once and keeps it in memory; pages only ever ask our own /api/logo path.
 */

export const LOGO_ORIGIN = "https://metadata.coinbase.com/equity_icons/";
/** Coinbase names each logo by a content hash, so a name always means the same picture. Raster only: no SVG from a third party on our origin. */
const FILE = /^[0-9a-f]{64}\.(png|jpe?g|webp)$/;
const TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const MAX_BYTES = 256 * 1024;
const MAX_CACHED = 400;
const REQUEST_TIMEOUT_MS = 8_000;

export type Logo = { body: Uint8Array; type: string };

/** The file name when `name` is a logo file we serve, else null. */
export function logoFile(name: string): string | null {
  return FILE.test(name) ? name : null;
}

/** Our path for a Coinbase logo URL, or null for anything else, so no page loads a logo from another host. */
export function logoPath(url: string | null): string | null {
  if (!url || !url.startsWith(LOGO_ORIGIN)) return null;
  const file = logoFile(url.slice(LOGO_ORIGIN.length));
  return file ? `/api/logo/${file}` : null;
}

const cache = new Map<string, Logo>();
const inflight = new Map<string, Promise<Logo | null>>();

/** The logo's bytes, from memory or fetched once from Coinbase. Null when it is missing, too big or not an image. */
export async function fetchLogo(file: string, fetcher: typeof fetch = fetch): Promise<Logo | null> {
  if (!logoFile(file)) return null;
  const hit = cache.get(file);
  if (hit) return hit;
  let pending = inflight.get(file);
  if (!pending) {
    pending = readLogo(file, fetcher).finally(() => inflight.delete(file));
    inflight.set(file, pending);
  }
  return pending;
}

async function readLogo(file: string, fetcher: typeof fetch): Promise<Logo | null> {
  let response: Response;
  try {
    response = await fetcher(LOGO_ORIGIN + file, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch {
    return null;
  }
  const type = (response.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (!response.ok || !TYPES.has(type)) return null;
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_BYTES) return null;
  const body = new Uint8Array(await response.arrayBuffer());
  if (body.byteLength === 0 || body.byteLength > MAX_BYTES) return null;
  const logo = { body, type };
  if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value as string);
  cache.set(file, logo);
  return logo;
}

/** For tests. */
export function clearLogoCache(): void {
  cache.clear();
  inflight.clear();
}
