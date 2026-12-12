"use client";

import { useCallback, useEffect, useState } from "react";
import { TxLink } from "@/components/record";
import { onWalletChange } from "@/components/wallet-events";
import { formatPrice, formatScore } from "@/lib/format";
import { tradeThresholdBps } from "@/lib/poolMath";
import type { DecisionRow, ResearchRow } from "@/lib/types";
import { StockTag } from "@/components/stock-icons";


type LatestPage = {
  network: string;
  rows: DecisionRow[];
  reports: Record<string, ResearchRow>;
};

type View = { state: "loading" } | { state: "ready"; data: LatestPage } | { state: "error"; message: string };

/** One check writes a row per stock within a few seconds. Rows this close to the newest belong to the same check. */
const SAME_CHECK_MS = 60_000;

/** The newest check: the newest row and the rows written just before it, one per stock. */
export function latestCheck(rows: DecisionRow[]): DecisionRow[] {
  if (rows.length === 0) return [];
  const newest = new Date(rows[0].recordedAt).getTime();
  const seen = new Set<string>();
  const check: DecisionRow[] = [];
  for (const row of rows) {
    if (newest - new Date(row.recordedAt).getTime() > SAME_CHECK_MS) break;
    if (seen.has(row.symbol)) continue;
    seen.add(row.symbol);
    check.push(row);
  }
  return check;
}

function percent(bps: number): string {
  return `${(Math.abs(bps) / 100).toFixed(2)}%`;
}

function verdict(row: DecisionRow): { word: string; tone: "buy" | "sell" | "wait" | "skip" } {
  if (row.kind === "buy") return { word: row.txHash ? "Bought" : "Buy", tone: "buy" };
  if (row.kind === "sell") return { word: row.txHash ? "Sold" : "Sell", tone: "sell" };
  if (row.kind === "wait") return { word: "Wait", tone: "wait" };
  return { word: "Skip", tone: "skip" };
}

function ago(iso: string, now: number): string {
  const seconds = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (seconds < 10) return "just now";
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  return `${Math.round(minutes / 60)} h ago`;
}

/** The gap agent's reasoning for one stock: the two prices, the gap between them, and the bar it has to clear. */
export function GapThought({ row, minGapBps, network }: { row: DecisionRow; minGapBps: number; network: string }) {
  const threshold =
    row.roundTripBps !== null && row.roundTripBps !== undefined ? tradeThresholdBps(minGapBps, row.roundTripBps) : minGapBps;
  const gap = row.gapBps;
  const fill = gap === null || !Number.isFinite(threshold) ? 0 : Math.min(Math.abs(gap) / threshold, 1);
  const pool = formatPrice(row.pool);
  const published = formatPrice(row.published);
  let sentence: string;
  if (gap === null) sentence = `No usable price, so it did nothing. (${row.reason})`;
  else if (row.reason === "gap is inside the cost") {
    sentence = `The pool is ${percent(gap)} ${gap < 0 ? "below" : "above"} the published price. A trade needs at least ${percent(threshold)} to beat the cost of trading, so it skipped.`;
  } else if (row.kind === "buy") {
    sentence = `The pool is ${percent(gap)} cheaper than the published price, more than the ${percent(threshold)} cost, so it bought.`;
  } else if (row.kind === "sell") {
    sentence = `The pool is ${percent(gap)} richer than the published price, more than the ${percent(threshold)} cost, so it sold.`;
  } else {
    sentence = `It did not trade: ${row.reason}.`;
  }
  return (
    <>
      <p>{sentence}</p>
      {gap !== null ? (
        <div className="thought-meter" aria-hidden="true">
          <span style={{ width: `${Math.round(fill * 100)}%` }} />
        </div>
      ) : null}
      <p className="soft num">
        {pool ? `Pool $${pool}` : "Pool unknown"} · {published ? `Published $${published}` : "Published unknown"}
        {gap !== null && Number.isFinite(threshold) ? ` · gap ${percent(gap)} of ${percent(threshold)} needed` : ""}
        {row.txHash ? (
          <>
            {" · "}
            <TxLink hash={row.txHash} network={network} />
          </>
        ) : null}
      </p>
    </>
  );
}

/** The research agent's reasoning for one stock: its scores and each gate it checked. */
export function ResearchThought({ row, report, network }: { row: DecisionRow; report: ResearchRow | undefined; network: string }) {
  if (!report) return <p>{row.reason}</p>;
  return (
    <>
      <p>
        The scores pointed to <strong>{report.proposed}</strong>.{" "}
        {row.kind === "wait" ? "A gate failed, so it waited." : row.kind === "refuse" ? `It did not trade: ${row.reason}.` : ""}
      </p>
      <p className="soft num">
        IDS {formatScore(report.ids)} · fundamentals {formatScore(report.fcs)} · trend {formatScore(report.tcs)} · sentiment{" "}
        {formatScore(report.ss)} · data seen {Math.round(report.coverage * 100)}%
      </p>
      <ul className="gates">
        {report.gates.map((gate) => (
          <li key={gate.id} className={gate.passed ? "gate-pass" : "gate-fail"}>
            <span aria-hidden="true">{gate.passed ? "✓" : "✗"}</span>
            <span className="visually-hidden">{gate.passed ? "Passed: " : "Failed: "}</span>
            {gate.label} <span className="soft">({gate.detail})</span>
          </li>
        ))}
      </ul>
      {report.thesis ? <p className="soft">{report.thesis}</p> : null}
      {row.txHash ? <TxLink hash={row.txHash} network={network} /> : null}
    </>
  );
}

/**
 * What the agent saw and decided on its latest check, one card per stock, with the reason in words.
 * It rereads every 15 seconds while the agent runs, and at once when the wallet card says something changed.
 */
export function AgentThinking({
  agent,
  minGapBps,
  tickMs,
  running,
  checking,
}: {
  agent: "gap" | "research";
  minGapBps: number;
  tickMs: number;
  /** Not paused: the worker checks on its own. */
  running: boolean;
  /** A check the owner started is in flight right now. */
  checking: boolean;
}) {
  const [view, setView] = useState<View>({ state: "loading" });
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/wallets/${agent}/history?page=1`, { cache: "no-store" });
      const body = (await response.json().catch(() => null)) as (LatestPage & { error?: string }) | null;
      if (!response.ok || !body) return setView({ state: "error", message: body?.error ?? "Could not read the agent's last check." });
      setView({ state: "ready", data: body });
    } catch {
      setView({ state: "error", message: "Could not reach the server." });
    }
  }, [agent]);

  useEffect(() => {
    void load();
    return onWalletChange(agent, () => void load());
  }, [agent, load]);

  // While the agent runs, the worker can check at any moment: follow it.
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void load(), 15_000);
    return () => clearInterval(timer);
  }, [running, load]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(timer);
  }, []);

  const minutes = Math.max(1, Math.round(tickMs / 60_000));
  const check = view.state === "ready" ? latestCheck(view.data.rows) : [];
  const last = check[0]?.recordedAt ?? null;

  return (
    <section className="panel thinking" aria-labelledby={`thinking-${agent}`} aria-busy={checking}>
      <div className="panel-head">
        <h2 id={`thinking-${agent}`}>What it&apos;s thinking</h2>
        <p className="soft">
          {checking
            ? "Checking now"
            : last
              ? `Last check ${ago(last, now)}${running ? ` · checks about every ${minutes} min` : " · stopped"}`
              : running
                ? `First check within ${minutes} min`
                : "Stopped"}
        </p>
      </div>

      {checking ? (
        <p className="thinking-live" role="status">
          <span className="pulse" aria-hidden="true" />
          Reading prices and weighing each stock. This can take up to a minute when it trades.
        </p>
      ) : null}

      {view.state === "loading" ? (
        <p className="soft" role="status">Reading the last check.</p>
      ) : view.state === "error" ? (
        <p role="alert">{view.message}</p>
      ) : check.length === 0 ? (
        <p className="soft">{running ? "No checks yet. Its first check shows here." : "No checks yet. Start the agent to see it think."}</p>
      ) : (
        <ul className={`thoughts${checking ? " thoughts-stale" : ""}`}>
          {check.map((row) => {
            const { word, tone } = verdict(row);
            return (
              <li key={row.id} className="thought">
                <div className="thought-head">
                  <StockTag symbol={row.symbol} strong />
                  <span className={`verdict verdict-${tone}`}>{word}</span>
                </div>
                {agent === "gap" ? (
                  <GapThought row={row} minGapBps={minGapBps} network={view.data.network} />
                ) : (
                  <ResearchThought row={row} report={view.data.reports[String(row.id)]} network={view.data.network} />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
