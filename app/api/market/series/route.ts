import { loadConfig } from "@/lib/config";
import { toLivePoints } from "@/lib/chart";
import { marketSeries } from "@/lib/db";
import { jsonError, jsonOk } from "@/lib/walletRoute";

export const dynamic = "force-dynamic";

/** Published and pool price from the worker's market checks for one stock, oldest first. Public, market fields only. */
export async function GET(request: Request) {
  const config = loadConfig();
  const asked = new URL(request.url).searchParams.get("symbol") ?? "";
  const symbol = config.watchlist.find((name) => name.toLowerCase() === asked.toLowerCase()) ?? null;
  if (!symbol) return jsonError(404, "Unknown symbol.");
  const points = toLivePoints(marketSeries(config.databasePath, symbol, 2000));
  return jsonOk({ symbol, network: config.network, points });
}
