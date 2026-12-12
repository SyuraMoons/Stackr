import { fetchLogo, logoFile } from "@/lib/logoProxy";

type Params = { params: Promise<{ file: string }> };

/** A stock logo, proxied from Coinbase so it loads on networks that block Coinbase's image host. */
export async function GET(_request: Request, { params }: Params) {
  const { file } = await params;
  const name = logoFile(file);
  const logo = name ? await fetchLogo(name) : null;
  if (!logo) {
    return new Response(null, { status: 404, headers: { "Cache-Control": "public, max-age=300" } });
  }
  return new Response(new Blob([logo.body as BlobPart], { type: logo.type }), {
    headers: {
      "Content-Type": logo.type,
      // The file name is a content hash, so the picture behind it never changes.
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
}
