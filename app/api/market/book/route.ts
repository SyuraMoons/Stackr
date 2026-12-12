import { loadConfig } from "@/lib/config";
import { marketSeries } from "@/lib/db";
import { readPoolBook } from "@/lib/poolBook";
import { jsonError, jsonOk } from "@/lib/walletRoute";

export const dynamic = "force-dynamic";

/** The pool's liquidity as an order book for one stock, with the published price beside it. Public, market data only. */
export async function GET(request: Request) {
  const config = loadConfig();
  const asked = new URL(request.url).searchParams.get("symbol") ?? "";
  const symbol = config.watchlist.find((name) => name.toLowerCase() === asked.toLowerCase()) ?? null;
  if (!symbol) return jsonError(404, "Unknown symbol.");

  try {
    const book = await readPoolBook(config.rpcUrl, symbol);
    const latest = marketSeries(config.databasePath, symbol, 1)[0] ?? null;
    const published = latest?.published ?? null;
    const gapBps = published ? Math.round(((book.mid - published) / published) * 10_000) : null;
    return jsonOk({ ...book, published, gapBps });
  } catch (error) {
    return jsonError(502, error instanceof Error ? error.message.slice(0, 200) : "Could not read the pool.");
  }
}
