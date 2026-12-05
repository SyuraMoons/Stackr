import { AgentCard } from "@/components/agents";
import { ActivityList } from "@/components/activity";
import { MarketTable } from "@/components/record";
import { ConnectBanner } from "@/components/run-button";
import { StatRow } from "@/components/stats";
import { AGENTS, summarizeBook } from "@/lib/agents";
import { loadConfig } from "@/lib/config";
import { countDecisions, latestDecisions, latestPerSymbol } from "@/lib/db";
import { poolReaderIsWired } from "@/lib/quotes";
import type { DecisionRow } from "@/lib/types";

export const dynamic = "force-dynamic";

export default function HomePage() {
  const config = loadConfig();
  const poolUnwired = !poolReaderIsWired();
  let perSymbol: DecisionRow[] = [];
  let recent: DecisionRow[] = [];
  let total = 0;
  let error: string | null = null;

  try {
    perSymbol = latestPerSymbol(config.databasePath, config.watchlist);
    recent = latestDecisions(config.databasePath, 10);
    total = countDecisions(config.databasePath);
  } catch (cause) {
    error = cause instanceof Error ? cause.message : "Could not read the log.";
  }

  const latest = new Map(perSymbol.map((row) => [row.symbol, row]));
  // The shared log has no wallet, so it is not any session's book. Cards show an empty book
  // until the tick records per wallet.
  const emptyBook = summarizeBook([]);
  const lastIso = recent[0]?.recordedAt ?? null;

  return (
    <main>
      <h1 className="page-title">Dashboard</h1>
      <ConnectBanner />
      <StatRow lastIso={lastIso} tickMs={config.tickMs} decisions={total} />
      <section className="section" id="agents" aria-labelledby="agents-heading">
        <h2 id="agents-heading">Agents</h2>
        <div className="agent-grid">
          {AGENTS.map((agent) => (
            <AgentCard
              key={agent.id}
              agent={agent}
              summary={emptyBook}
              poolUnwired={poolUnwired}
              symbols={config.watchlist}
              latest={latest}
              minGapBps={config.minGapBps}
            />
          ))}
        </div>
      </section>
      {error ? (
        <section className="section" id="markets">
          <h2>Markets</h2>
          <p className="soft">{error}</p>
        </section>
      ) : (
        <MarketTable
          symbols={config.watchlist}
          latest={latest}
          poolUnwired={poolUnwired}
          minGapBps={config.minGapBps}
        />
      )}
      <ActivityList rows={recent} error={error} />
    </main>
  );
}
