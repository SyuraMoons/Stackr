"use client";

import { useCallback, useEffect, useState } from "react";
import { SessionHistory } from "@/components/history";
import { Pager, ScrollBox, useLocalPages } from "@/components/pager";
import { GapBook, ResearchBook, TxLink } from "@/components/record";
import { onWalletChange } from "@/components/wallet-events";
import { formatTime } from "@/lib/format";
import type { DecisionRow, ResearchRow } from "@/lib/types";
import type { TreasuryWire } from "@/lib/treasury";

export type TreasuryResponse = TreasuryWire & { decisions: DecisionRow[]; reports: Record<string, ResearchRow> };

export type TreasuryView =
  | { state: "loading" }
  | { state: "none" }
  | { state: "ready"; data: TreasuryResponse }
  | { state: "error"; message: string };

/** One agent wallet's treasury. Rereads when its money moves, and each minute for the worker's trades. */
export function useTreasury(agent: "gap" | "research", enabled = true) {
  const [view, setView] = useState<TreasuryView>({ state: "loading" });
  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/wallets/${agent}/treasury`, { cache: "no-store" });
      if (response.status === 404) return setView({ state: "none" });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        return setView({ state: "error", message: body?.error ?? "Could not read the treasury." });
      }
      setView({ state: "ready", data: (await response.json()) as TreasuryResponse });
    } catch {
      setView({ state: "error", message: "Could not reach the server." });
    }
  }, [agent]);
  useEffect(() => {
    if (!enabled) return;
    void load();
    const stop = onWalletChange(agent, () => void load());
    const timer = setInterval(() => void load(), 60_000);
    return () => {
      stop();
      clearInterval(timer);
    };
  }, [agent, enabled, load]);
  return { view, load };
}

/** Profit on the money put in: value now plus what was taken out, minus what was put in. Null when it cannot be known. */
export function profitOf(summary: TreasuryResponse["summary"]): { amount: number; pct: number } | null {
  if (summary.valueNow === null || summary.withdrawn === null || !summary.depositsPriced || !(summary.deposited > 0)) return null;
  const amount = summary.valueNow + summary.withdrawn - summary.deposited;
  return { amount, pct: amount / summary.deposited };
}

export const trimmed = (value: string) => (value.includes(".") ? value.replace(/0+$/, "").replace(/\.$/, "") : value);

/** Deposits and withdrawals, newest first. */
function MoneyLedger({ data }: { data: TreasuryResponse }) {
  if (data.ledger.length === 0) return <p className="soft">No deposits or withdrawals yet.</p>;
  return (
    <table className="ledger">
      <thead>
        <tr>
          <th scope="col">When</th>
          <th scope="col">Type</th>
          <th scope="col" className="num">Amount</th>
          <th scope="col">Transaction</th>
        </tr>
      </thead>
      <tbody>
        {data.ledger.map((entry) => (
          <tr key={entry.id}>
            <td data-label="When">{formatTime(entry.recordedAt)}</td>
            <td data-label="Type">{entry.kind === "deposit" ? "Deposit" : "Withdraw"}</td>
            <td data-label="Amount" className="num">
              {trimmed(entry.amount)} {entry.asset}
            </td>
            <td data-label="Transaction">
              <TxLink hash={entry.txHash} network={data.network} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** History in two tabs: what the agent decided, session by session, and the money that moved in and out. */
export function AgentHistory({ agent, treasury }: { agent: "gap" | "research"; treasury: TreasuryView }) {
  const [tab, setTab] = useState<"decisions" | "money">("decisions");
  return (
    <section className="panel" aria-labelledby={`history-heading-${agent}`}>
      <div className="panel-head">
        <h2 id={`history-heading-${agent}`}>History</h2>
        <div className="segmented" role="group" aria-label="Show">
          <button
            type="button"
            className={tab === "decisions" ? "seg-on" : ""}
            aria-pressed={tab === "decisions"}
            onClick={() => setTab("decisions")}
          >
            Decisions
          </button>
          <button
            type="button"
            className={tab === "money" ? "seg-on" : ""}
            aria-pressed={tab === "money"}
            onClick={() => setTab("money")}
          >
            Deposits &amp; withdrawals
          </button>
        </div>
      </div>
      {tab === "decisions" ? (
        <SessionHistory agent={agent} />
      ) : treasury.state === "ready" ? (
        <>
          {treasury.data.depositNote ? (
            <p className="soft" role="status">
              {treasury.data.depositNote}
            </p>
          ) : null}
          <MoneyLedger data={treasury.data} />
          <p className="soft">Gas paid on trades: {trimmed(treasury.data.summary.gasEth)} ETH.</p>
        </>
      ) : treasury.state === "error" ? (
        <p role="alert">{treasury.message}</p>
      ) : (
        <p className="soft" role="status">
          Reading deposits and withdrawals.
        </p>
      )}
    </section>
  );
}

const AGENT_TITLE = { gap: "Gap agent", research: "Research agent" } as const;

/** One agent's decisions on one stock, a page at a time in its own scroll box. */
function Books({ data, agent, symbol }: { data: TreasuryResponse | null; agent: "gap" | "research"; symbol: string; note?: string }) {
  const rows = data ? data.decisions.filter((row) => row.symbol === symbol) : [];
  const { shown, meta, go, box } = useLocalPages(rows, 20);
  return (
    <section className="panel" aria-labelledby={`book-${agent}`}>
      <div className="panel-head">
        <h2 id={`book-${agent}`}>{AGENT_TITLE[agent]}</h2>
        <p className="soft">{rows.length === 0 ? "No decisions on this stock yet" : `${rows.length} decision${rows.length === 1 ? "" : "s"}`}</p>
      </div>
      {rows.length > 0 && data ? (
        <>
          <ScrollBox boxRef={box} label={`${AGENT_TITLE[agent]} decisions on ${symbol}, page ${meta.page} of ${meta.pages}`}>
            {agent === "gap" ? (
              <GapBook bare rows={shown} showStock={false} network={data.network} empty="" />
            ) : (
              <ResearchBook bare rows={shown} reports={data.reports} showStock={false} network={data.network} empty="" />
            )}
          </ScrollBox>
          <Pager meta={meta} count={shown.length} onGo={go} label={`${AGENT_TITLE[agent]} pages`} />
        </>
      ) : null}
    </section>
  );
}

/** One agent wallet's decisions on one stock, for the stock page. */
export function AgentBook({ agent, symbol }: { agent: "gap" | "research"; symbol: string }) {
  const { view } = useTreasury(agent);
  if (view.state === "ready") return <Books data={view.data} agent={agent} symbol={symbol} />;
  const note =
    view.state === "loading"
      ? "Reading decisions."
      : view.state === "none"
        ? "No agent wallet yet. Set one up on the agent's page."
        : view.message;
  return (
    <section className="panel" aria-labelledby={`book-${agent}`}>
      <div className="panel-head">
        <h2 id={`book-${agent}`}>{AGENT_TITLE[agent]}</h2>
      </div>
      <p className="soft" role={view.state === "error" ? "alert" : "status"}>
        {note}
      </p>
    </section>
  );
}
