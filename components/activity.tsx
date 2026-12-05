import Link from "next/link";
import { decisionTone, decisionWord, formatGap, formatTime } from "@/lib/format";
import type { DecisionRow } from "@/lib/types";

export function ActivityList({ rows, error }: { rows: DecisionRow[]; error: string | null }) {
  return (
    <section className="section" id="activity" aria-labelledby="activity-heading">
      <h2 id="activity-heading">Recent activity</h2>
      <p className="soft">Worker log, all wallets. This is not your session's book.</p>
      {error ? <p className="soft">{error}</p> : null}
      {!error && rows.length === 0 ? <p className="soft">No decisions yet.</p> : null}
      {rows.length > 0 ? (
        <ul className="activity card">
          {rows.map((row) => (
            <li key={row.id}>
              <span className={`decision ${decisionTone(row.kind)}`}>{decisionWord(row.kind)}</span>
              <Link href={`/stocks/${encodeURIComponent(row.symbol)}`}>{row.symbol}</Link>
              <span className="num soft">{formatGap(row.gapBps) ?? "No gap"}</span>
              <span className="activity-why">{row.reason}</span>
              <time className="num soft" dateTime={row.recordedAt}>
                {formatTime(row.recordedAt)}
              </time>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
