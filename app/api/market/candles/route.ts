import { loadConfig } from "@/lib/config";
import { toBars } from "@/lib/chart";
import { candlesFor } from "@/lib/db";
import { companyFor } from "@/lib/research/companies";
import { completedSessions, loadCandles } from "@/lib/research/candles";
import { jsonError } from "@/lib/walletRoute";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** Daily candles of the real stock behind a listed token. Public. Falls back to stored bars when Tiingo fails. */
export async function GET(request: Request) {
  const config = loadConfig();
  const asked = new URL(request.url).searchParams.get("symbol") ?? "";
  const symbol = config.watchlist.find((name) => name.toLowerCase() === asked.toLowerCase()) ?? null;
  if (!symbol) return jsonError(404, "Unknown symbol.");
  const company = companyFor(symbol);
  if (!company) return jsonError(404, "No price history for this stock.");

  let error: string | null = null;
  let rows;
  try {
    rows = await loadCandles(symbol, company.ticker, { databasePath: config.databasePath, apiKey: config.tiingoApiKey });
  } catch (cause) {
    console.error("candles failed", cause);
    error = "Daily prices could not be refreshed just now.";
    rows = completedSessions(candlesFor(config.databasePath, symbol));
  }
  return NextResponse.json(
    { symbol, ticker: company.ticker, candles: toBars(rows), error },
    { headers: { "Cache-Control": error ? "no-store" : "public, s-maxage=3600" } },
  );
}
