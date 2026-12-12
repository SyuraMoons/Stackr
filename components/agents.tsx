import Link from "next/link";
import { GapMeter } from "@/components/gap-meter";
import { RunButton } from "@/components/run-button";
import { agentStatus, statusWord, type AgentDef, type BookSummary } from "@/lib/agents";
import { decisionWord, formatTime } from "@/lib/format";
import type { DecisionRow } from "@/lib/types";

export function AgentCard({
  agent,
  summary,
  poolUnwired,
  symbols,
  latest,
  minGapBps,
}: {
  agent: AgentDef;
  summary: BookSummary;
  poolUnwired: boolean;
  symbols: string[];
  latest: Map<string, DecisionRow>;
  minGapBps: number;
}) {
  const status = agentStatus(agent.id, poolUnwired);
  const headingId = `agent-${agent.id}`;
  return (
    <article className="card agent-card" aria-labelledby={headingId}>
      <header className="card-head">
        <h3 id={headingId}>
          <Link href={`/agents/${agent.id}`}>{agent.name}</Link>
        </h3>
        <span className={`badge badge-${status}`}>
          <span className="dot" aria-hidden="true" />
          {statusWord(status)}
        </span>
      </header>
      <p className="card-copy soft">{agent.summary}</p>
      {agent.id === "gap" ? (
        <ul className="meters" aria-label="Gap against threshold">
          {symbols.map((symbol) => (
            <GapMeter key={symbol} symbol={symbol} row={latest.get(symbol) ?? null} minGapBps={minGapBps} />
          ))}
        </ul>
      ) : null}
      <p className="last-line">
        {summary.last ? (
          <>
            <span className="soft">Your last decision </span>
            {decisionWord(summary.last.kind)} {summary.last.symbol} at {formatTime(summary.last.recordedAt)}
          </>
        ) : (
          <span className="soft">No decisions yet for this wallet.</span>
        )}
      </p>
      <footer className="card-foot">
        <RunButton agent={agent.id} runnable={agent.runnable} />
        <Link href={`/agents/${agent.id}`} className="card-link">
          View book
        </Link>
      </footer>
    </article>
  );
}
