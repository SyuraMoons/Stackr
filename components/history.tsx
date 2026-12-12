"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { GapBook, ResearchBook } from "@/components/record";
import { Pager } from "@/components/pager";
import { onWalletChange } from "@/components/wallet-events";
import { formatTime } from "@/lib/format";
import type { SessionInfo } from "@/lib/sessions";
import type { DecisionRow, ResearchRow } from "@/lib/types";

type HistoryRow = DecisionRow & { session: number };

type HistoryPage = {
  network: string;
  page: number;
  pages: number;
  total: number;
  pageSize: number;
  sessions: SessionInfo[];
  rows: HistoryRow[];
  reports: Record<string, ResearchRow>;
};

type View =
  | { state: "loading" }
  | { state: "ready"; data: HistoryPage }
  | { state: "error"; message: string };

/** Rows of one page, split where the session changes. Rows are newest first, so sessions are too. */
function groupRows(rows: HistoryRow[]): { session: number; rows: HistoryRow[] }[] {
  const groups: { session: number; rows: HistoryRow[] }[] = [];
  for (const row of rows) {
    const last = groups.at(-1);
    if (last && last.session === row.session) last.rows.push(row);
    else groups.push({ session: row.session, rows: [row] });
  }
  return groups;
}

function sessionLine(info: SessionInfo | undefined): string {
  if (!info) return "";
  const count = `${info.count} decision${info.count === 1 ? "" : "s"}`;
  const end = info.running ? "running" : info.pausedAt ? `paused ${formatTime(info.pausedAt)}` : "paused";
  return `Started ${formatTime(info.startedAt)} · ${end} · ${count}`;
}

/**
 * The agent's decisions, newest first, grouped into sessions (a pause ends one, a resume starts the next),
 * in a box that scrolls on its own, a page at a time.
 */
export function SessionHistory({ agent }: { agent: "gap" | "research" }) {
  const [page, setPage] = useState(1);
  const [view, setView] = useState<View>({ state: "loading" });
  const box = useRef<HTMLDivElement>(null);

  const load = useCallback(
    async (target: number) => {
      try {
        const response = await fetch(`/api/wallets/${agent}/history?page=${target}`, { cache: "no-store" });
        const body = (await response.json().catch(() => null)) as (HistoryPage & { error?: string }) | null;
        if (response.status === 404) return setView({ state: "error", message: "No agent wallet yet." });
        if (!response.ok || !body) return setView({ state: "error", message: body?.error ?? "Could not read the history." });
        setView({ state: "ready", data: body });
        if (body.page !== target) setPage(body.page);
      } catch {
        setView({ state: "error", message: "Could not reach the server." });
      }
    },
    [agent],
  );

  useEffect(() => {
    void load(page);
  }, [load, page]);

  // New decisions land on page 1, so only that page follows the wallet card and the worker.
  useEffect(() => {
    if (page !== 1) return;
    const stop = onWalletChange(agent, () => void load(1));
    const timer = setInterval(() => void load(1), 60_000);
    return () => {
      stop();
      clearInterval(timer);
    };
  }, [agent, page, load]);

  function go(target: number) {
    setPage(target);
    box.current?.scrollTo({ top: 0 });
  }

  const empty = "No decisions yet. Start the agent.";
  if (view.state === "loading") {
    return (
      <section className="history" aria-label="History">
        
        <p className="soft" role="status">Reading the history.</p>
      </section>
    );
  }
  if (view.state === "error") {
    return (
      <section className="history" aria-label="History">
        
        <p role="alert">{view.message}</p>
        <button type="button" className="action" onClick={() => void load(page)}>Try again</button>
      </section>
    );
  }

  const { data } = view;
  const byNumber = new Map(data.sessions.map((info) => [info.number, info]));
  const groups = groupRows(data.rows);

  return (
    <section className="history" aria-labelledby={`history-${agent}`}>
      <div className="history-head">
        <h3 id={`history-${agent}`} className="visually-hidden">Decisions</h3>
        <p className="soft">
          {data.total === 0
            ? "Nothing yet."
            : `${data.total} decision${data.total === 1 ? "" : "s"} over ${data.sessions.length} session${data.sessions.length === 1 ? "" : "s"}. A new session starts each time you resume the agent.`}
        </p>
      </div>
      {data.total === 0 ? (
        <p className="soft">{empty}</p>
      ) : (
        <div className="history-scroll" ref={box} tabIndex={0} role="region" aria-label={`History, page ${data.page} of ${data.pages}`}>
          {groups.map((group) => (
            <div className="history-session" key={`${group.session}-${group.rows[0].id}`}>
              <p className="history-session-head">
                <strong>Session {group.session}</strong>
                <span className="soft">{sessionLine(byNumber.get(group.session))}</span>
              </p>
              {agent === "gap" ? (
                <GapBook bare rows={group.rows} showStock network={data.network} empty={empty} />
              ) : (
                <ResearchBook bare rows={group.rows} reports={data.reports} network={data.network} empty={empty} />
              )}
            </div>
          ))}
        </div>
      )}
      <Pager meta={data} count={data.rows.length} onGo={go} label="History pages" />
    </section>
  );
}
