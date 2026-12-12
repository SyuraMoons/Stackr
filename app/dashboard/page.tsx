import Link from "next/link";
import { ActivityFeed } from "@/components/activity-feed";
import { MarketCards } from "@/components/markets";
import { MyAgents } from "@/components/portfolio";
import { NextCheck } from "@/components/stats";
import { AGENTS } from "@/lib/agents";
import { loadConfig } from "@/lib/config";
import { latestPerSymbol } from "@/lib/db";
import { poolReaderIsWired } from "@/lib/quotes";
import type { DecisionRow } from "@/lib/types";

export const dynamic = "force-dynamic";

export default function HomePage() {
  const config = loadConfig();
  let perSymbol: DecisionRow[] = [];
  let error: string | null = null;
  try {
    perSymbol = latestPerSymbol(config.databasePath, config.watchlist);
  } catch (cause) {
    error = cause instanceof Error ? cause.message : "Could not read the log.";
  }
  const latest = new Map(perSymbol.map((row) => [row.symbol, row]));
  const lastIso = perSymbol.map((row) => row.recordedAt).sort().at(-1) ?? null;

  return (
    <main className="page-stack">
      <MyAgents agents={AGENTS} hero />
      <section aria-labelledby="markets-heading">
        <div className="panel-head">
          <h2 id="markets-heading">Markets</h2>
          <p className="soft">
            <NextCheck lastIso={lastIso} tickMs={config.tickMs} /> · <Link href="/markets">All price checks →</Link>
          </p>
        </div>
        {error ? (
          <p role="alert">{error}</p>
        ) : (
          <MarketCards symbols={config.watchlist} latest={latest} poolUnwired={!poolReaderIsWired()} minGapBps={config.minGapBps} />
        )}
      </section>
      <ActivityFeed />
    </main>
  );
}
