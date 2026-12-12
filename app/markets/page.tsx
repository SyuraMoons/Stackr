import type { Metadata } from "next";
import { MarketChecks } from "@/components/market-checks";
import { MarketCards } from "@/components/markets";
import { Crumbs } from "@/components/record";
import { StockBoard } from "@/components/stock-board";
import { loadConfig } from "@/lib/config";
import { latestPerSymbol } from "@/lib/db";
import { fetchListing, summarize, type ListedStock } from "@/lib/listing";
import { usSession } from "@/lib/marketHours";
import { poolReaderIsWired } from "@/lib/quotes";
import type { DecisionRow } from "@/lib/types";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Markets · Stackr" };

export default async function MarketsPage() {
  const config = loadConfig();
  let latest = new Map<string, DecisionRow>();
  let error: string | null = null;
  try {
    latest = new Map(latestPerSymbol(config.databasePath, config.watchlist).map((row) => [row.symbol, row]));
  } catch (cause) {
    error = cause instanceof Error ? cause.message : "Could not read the log.";
  }

  let listing: ListedStock[] | null = null;
  try {
    listing = await fetchListing();
  } catch {
    listing = null;
  }
  const session = usSession(Date.now());
  const testnet = config.network !== "base";

  return (
    <main className="page-stack">
      <header className="page-head">
        <Crumbs trail={[{ label: "Dashboard", href: "/dashboard" }, { label: "Markets" }]} />
        <h1>Markets</h1>
        <p className="lede">
          The stocks the agents trade. A trade needs the pool price to sit at least {(config.minGapBps / 100).toFixed(2)}% away from
          the published price, and more when the trading cost is higher.
        </p>
        <p className="market-status">
          <span className={`verdict${session.open ? " verdict-buy" : ""}`}>{session.open ? "US market open" : "US market closed"}</span>
          <span className="soft">
            {session.open
              ? "Published prices are current. The agents may trade."
              : `Published prices are paused, so the agents sit out. (${session.reason})`}
          </span>
        </p>
      </header>
      <h2>Traded by the agents</h2>
      {error ? (
        <p role="alert">{error}</p>
      ) : (
        <MarketCards symbols={config.watchlist} latest={latest} poolUnwired={!poolReaderIsWired()} minGapBps={config.minGapBps} />
      )}
      {listing ? (
        <>
          {testnet ? (
            <p className="board-note" role="note">
              This is Coinbase’s list of Base mainnet tokens. The testnet agents trade test tokens, so the contracts below are not the ones they use.
            </p>
          ) : null}
          <StockBoard
            rows={listing}
            summary={summarize(listing, config.watchlist)}
            watchlist={config.watchlist}
            explorer={testnet ? null : "https://basescan.org/token/"}
          />
        </>
      ) : (
        <section className="panel" aria-labelledby="board-heading">
          <h2 id="board-heading">All tokenized stocks</h2>
          <p role="alert">Could not load Coinbase’s stock list right now. Reload in a moment.</p>
        </section>
      )}
      <MarketChecks minGapBps={config.minGapBps} />
    </main>
  );
}
