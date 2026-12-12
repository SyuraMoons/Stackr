import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { clearLogoCache, fetchLogo, LOGO_ORIGIN, logoFile, logoPath } from "./logoProxy.ts";

beforeEach(() => clearLogoCache());

const FILE = `${"0123456789abcdef".repeat(4)}.png`;

function fakeFetch(response: () => Response, calls: string[] = []): typeof fetch {
  return (async (input: URL | string) => {
    calls.push(String(input));
    return response();
  }) as typeof fetch;
}

const png = () => new Response(new Uint8Array([137, 80, 78, 71]), { headers: { "content-type": "image/png" } });

test("logoPath maps a Coinbase logo to our own path and drops anything else", () => {
  assert.equal(logoPath(LOGO_ORIGIN + FILE), `/api/logo/${FILE}`);
  assert.equal(logoPath(null), null);
  assert.equal(logoPath(`https://example.test/equity_icons/${FILE}`), null);
  assert.equal(logoPath(`${LOGO_ORIGIN}../secret.png`), null);
  assert.equal(logoPath(`${LOGO_ORIGIN}${FILE}?x=1`), null);
  assert.equal(logoPath(LOGO_ORIGIN + FILE.replace(".png", ".svg")), null);
});

test("logoFile accepts only a hash-named raster file", () => {
  assert.equal(logoFile(FILE), FILE);
  assert.equal(logoFile(FILE.replace(".png", ".webp")), FILE.replace(".png", ".webp"));
  assert.equal(logoFile("nvda.png"), null);
  assert.equal(logoFile(`${FILE}/x`), null);
});

test("fetchLogo fetches once and serves later reads from memory", async () => {
  const calls: string[] = [];
  const fetcher = fakeFetch(png, calls);
  const first = await fetchLogo(FILE, fetcher);
  const second = await fetchLogo(FILE, fetcher);
  assert.equal(first?.type, "image/png");
  assert.deepEqual([...(second?.body ?? [])], [137, 80, 78, 71]);
  assert.deepEqual(calls, [LOGO_ORIGIN + FILE]);
});

test("fetchLogo refuses a non-image, a failed read and a thrown fetch, and caches none of them", async () => {
  const html = () => new Response("<html>blocked</html>", { headers: { "content-type": "text/html" } });
  assert.equal(await fetchLogo(FILE, fakeFetch(html)), null);
  assert.equal(await fetchLogo(FILE, fakeFetch(() => new Response(null, { status: 404 }))), null);
  assert.equal(await fetchLogo(FILE, (async () => { throw new Error("offline"); }) as typeof fetch), null);
  assert.equal((await fetchLogo(FILE, fakeFetch(png)))?.type, "image/png");
});

test("fetchLogo refuses a logo over the size cap", async () => {
  const big = () => new Response(new Uint8Array(300 * 1024), { headers: { "content-type": "image/png" } });
  assert.equal(await fetchLogo(FILE, fakeFetch(big)), null);
});

test("fetchLogo never fetches a name that is not a logo file", async () => {
  const calls: string[] = [];
  assert.equal(await fetchLogo("../etc/passwd", fakeFetch(png, calls)), null);
  assert.deepEqual(calls, []);
});
