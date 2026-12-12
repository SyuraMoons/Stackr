import { loadConfig } from "@/lib/config";
import { countMarketChecks, marketChecksPage } from "@/lib/db";
import { jsonError, jsonOk } from "@/lib/walletRoute";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 20;

/** One page of the shared market checks the worker logs each tick (no owner), newest first. Public. */
export async function GET(request: Request) {
  const config = loadConfig();
  const params = new URL(request.url).searchParams;
  const asked = params.get("symbol");
  const symbol = asked ? (config.watchlist.find((name) => name.toLowerCase() === asked.toLowerCase()) ?? null) : null;
  if (asked && !symbol) return jsonError(404, "Unknown symbol.");

  const total = countMarketChecks(config.databasePath, symbol);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const requested = Number.parseInt(params.get("page") ?? "1", 10);
  const page = Number.isFinite(requested) ? Math.min(Math.max(requested, 1), pages) : 1;
  // Public: only market fields. Owner, wallet and transaction never leave, even though these rows have none.
  const rows = marketChecksPage(config.databasePath, symbol, PAGE_SIZE, (page - 1) * PAGE_SIZE).map((row) => ({
    id: row.id,
    recordedAt: row.recordedAt,
    symbol: row.symbol,
    published: row.published,
    pool: row.pool,
    gapBps: row.gapBps,
    roundTripBps: row.roundTripBps ?? null,
    kind: row.kind,
    reason: row.reason,
  }));
  return jsonOk({ network: config.network, page, pages, total, pageSize: PAGE_SIZE, rows });
}
