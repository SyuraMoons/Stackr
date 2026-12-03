import { loadConfig } from "@/lib/config";
import { latestDecisions } from "@/lib/db";
import type { DecisionRow } from "@/lib/types";

export const dynamic = "force-dynamic";

export default function HomePage() {
  const config = loadConfig();
  let rows: DecisionRow[] = [];
  let error: string | null = null;

  try {
    rows = latestDecisions(config.databasePath);
  } catch (cause) {
    error = cause instanceof Error ? cause.message : "Could not read the log.";
  }

  return (
    <main>
      <p className="kicker">Base · one wallet</p>
      <h1>Stackr</h1>
      <p className="lede">
        Compares Coinbase&apos;s published value of a tokenized stock with the Base pool
        price. Trades only when the gap covers the cost. Refusals stay on the page.
      </p>
      <p className="note">
        Watching {config.watchlist.join(", ")}. Threshold {config.minGapBps} bps. Cap $
        {config.maxTradeUsd}. The pool read is not wired, so ticks refuse until it is.
      </p>
      {error ? <p className="empty">{error}</p> : null}
      {rows.length === 0 ? (
        <p className="empty">No decisions yet. Start the app and the worker will write the first tick.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>When</th>
              <th>Stock</th>
              <th>Decision</th>
              <th>Why</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td>{row.recordedAt.replace("T", " ").slice(0, 16)} UTC</td>
                <td>{row.symbol}</td>
                <td className={`kind ${row.kind}`}>{row.kind}</td>
                <td>{row.reason}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </main>
  );
}
