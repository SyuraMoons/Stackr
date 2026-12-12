import type { Metadata } from "next";
import { MarketChecks } from "@/components/market-checks";
import { MarketCards } from "@/components/markets";
import { StockHeading, UnknownSymbol } from "@/components/record";
import { RequireSession } from "@/components/session";
import { OrderBook } from "@/components/order-book";
import { StockChart } from "@/components/stock-chart";
import { AgentBook } from "@/components/treasury";
import { loadConfig } from "@/lib/config";
import { latestPerSymbol } from "@/lib/db";
import { poolReaderIsWired } from "@/lib/quotes";
import type { DecisionRow } from "@/lib/types";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{ symbol: string }>;
};

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const symbol = canonicalOrRaw(await params);
  return { title: `${symbol} · Stackr` };
}

export default async function StockPage({ params }: PageProps) {
  const config = loadConfig();
  const raw = readSymbol((await params).symbol);
  const symbol = config.watchlist.find((name) => name.toLowerCase() === raw.toLowerCase()) ?? null;

  if (!symbol) {
    return (
      <main>
        <UnknownSymbol symbol={raw || "This symbol"} />
      </main>
    );
  }

  const poolUnwired = !poolReaderIsWired();
  let latestRow: DecisionRow | null = null;
  let error: string | null = null;

  try {
    latestRow = latestPerSymbol(config.databasePath, config.watchlist).find((row) => row.symbol === symbol) ?? null;
  } catch (cause) {
    error = cause instanceof Error ? cause.message : "Could not read the log.";
  }

  const latest = new Map<string, DecisionRow>();
  if (latestRow) latest.set(symbol, latestRow);

  return (
    <main className="page-stack">
      <StockHeading symbol={symbol} />
      <div className="stock-trade-grid">
        <StockChart symbol={symbol} />
        <OrderBook symbol={symbol} />
      </div>
      {error ? (
        <p role="alert">{error}</p>
      ) : (
        <MarketCards symbols={[symbol]} latest={latest} poolUnwired={poolUnwired} minGapBps={config.minGapBps} link={false} />
      )}
      <MarketChecks symbol={symbol} minGapBps={config.minGapBps} />
      <RequireSession>
        <div className="books-grid">
          <AgentBook agent="gap" symbol={symbol} />
          <AgentBook agent="research" symbol={symbol} />
        </div>
      </RequireSession>
    </main>
  );
}

function readSymbol(value: string): string {
  try {
    return decodeURIComponent(value).trim();
  } catch {
    return value.trim();
  }
}

function canonicalOrRaw(params: { symbol: string }): string {
  const raw = readSymbol(params.symbol);
  const config = loadConfig();
  return config.watchlist.find((name) => name.toLowerCase() === raw.toLowerCase()) ?? (raw || "Stock");
}
