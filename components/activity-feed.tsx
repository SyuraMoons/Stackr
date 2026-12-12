"use client";

import Link from "next/link";
import { Pager, ScrollBox, usePaged } from "@/components/pager";
import { TxLink } from "@/components/record";
import { useSession } from "@/components/session";
import { formatGap, formatTime } from "@/lib/format";
import type { DecisionRow } from "@/lib/types";
import { StockTag } from "@/components/stock-icons";

type ActivityRow = DecisionRow & { agent: "gap" | "research" | null };

const AGENT_NAME = { gap: "Gap agent", research: "Research agent" } as const;

function verdict(row: DecisionRow): { word: string; tone: "buy" | "sell" | "wait" | "skip" } {
  if (row.kind === "buy") return { word: row.txHash ? "Bought" : "Buy", tone: "buy" };
  if (row.kind === "sell") return { word: row.txHash ? "Sold" : "Sell", tone: "sell" };
  if (row.kind === "wait") return { word: "Wait", tone: "wait" };
  return { word: "Skip", tone: "skip" };
}

/** The signed-in owner's decisions from both agents, newest first, a page at a time in its own scroll box. */
export function ActivityFeed() {
  const { session } = useSession();
  if (!session) {
    return (
      <section className="panel" aria-labelledby="activity-heading">
        <div className="panel-head">
          <h2 id="activity-heading">Your activity</h2>
        </div>
        <p className="soft">Connect a wallet to see what your agents decided.</p>
      </section>
    );
  }
  return <SignedInFeed />;
}

function SignedInFeed() {
  const { view, go, box } = usePaged<{ network: string; rows: ActivityRow[] }>((page) => `/api/activity?page=${page}`, {
    agents: ["gap", "research"],
  });

  return (
    <section className="panel" aria-labelledby="activity-heading">
      <div className="panel-head">
        <h2 id="activity-heading">Your activity</h2>
        {view.state === "ready" ? (
          <p className="soft">
            {view.data.total === 0 ? "Nothing yet" : `${view.data.total} decision${view.data.total === 1 ? "" : "s"} by your agents`}
          </p>
        ) : null}
      </div>
      {view.state === "loading" ? (
        <p className="soft" role="status">
          Reading your activity.
        </p>
      ) : view.state === "error" ? (
        <p role="alert">{view.message}</p>
      ) : view.data.total === 0 ? (
        <p className="soft">No decisions yet. Start an agent and its checks show here.</p>
      ) : (
        <>
          <ScrollBox boxRef={box} label={`Your activity, page ${view.data.page} of ${view.data.pages}`}>
            <ul className="feed">
              {view.data.rows.map((row) => {
                const { word, tone } = verdict(row);
                return (
                  <li key={row.id}>
                    <span className={`verdict verdict-${tone}`}>{word}</span>
                    <span className="feed-main">
                      <span>
                        <StockTag symbol={row.symbol} strong href={`/stocks/${encodeURIComponent(row.symbol)}`} />
                        {row.agent ? (
                          <>
                            {" · "}
                            <Link href={`/agents/${row.agent}`} className="soft">
                              {AGENT_NAME[row.agent]}
                            </Link>
                          </>
                        ) : null}
                        {row.gapBps !== null ? <span className="soft num"> · gap {formatGap(row.gapBps)}</span> : null}
                      </span>
                      <span className="soft feed-why">{row.reason}</span>
                    </span>
                    <span className="feed-side">
                      <time className="num soft" dateTime={row.recordedAt}>
                        {formatTime(row.recordedAt)}
                      </time>
                      {row.txHash ? <TxLink hash={row.txHash} network={view.data.network} /> : null}
                    </span>
                  </li>
                );
              })}
            </ul>
          </ScrollBox>
          <Pager meta={view.data} count={view.data.rows.length} onGo={go} label="Activity pages" />
        </>
      )}
    </section>
  );
}
