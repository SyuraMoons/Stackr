"use client";

import { useCallback, useEffect, useState } from "react";
import { GapBook, ResearchBook, TxLink } from "@/components/record";
import { formatPercent, formatTime, formatUsd } from "@/lib/format";
import type { DecisionRow, ResearchRow } from "@/lib/types";
import type { TreasuryWire } from "@/lib/treasury";

type TreasuryResponse = TreasuryWire & { decisions: DecisionRow[]; reports: Record<string, ResearchRow> };

type View =
  | { state: "loading" }
  | { state: "none" }
  | { state: "ready"; data: TreasuryResponse }
  | { state: "error"; message: string };

function useTreasury(agent: "gap" | "research") {
  const [view, setView] = useState<View>({ state: "loading" });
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
    void load();
  }, [load]);
  return { view, load };
}

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="stat-tile">
      <dt>{label}</dt>
      <dd className="num">{value}</dd>
      {note ? <p className="soft">{note}</p> : null}
    </div>
  );
}

const trimmed = (value: string) => (value.includes(".") ? value.replace(/0+$/, "").replace(/\.$/, "") : value);

/** One agent wallet's treasury: money in and out, shares held, the result against holding, every decision. */
export function Treasury({ agent }: { agent: "gap" | "research" }) {
  const { view, load } = useTreasury(agent);

  if (view.state === "loading") {
    return (
      <section className="section" aria-label="Treasury">
        <p className="soft" role="status">Reading the treasury.</p>
      </section>
    );
  }
  if (view.state === "none") return null; // The wallet card above already offers to create one.
  if (view.state === "error") {
    return (
      <section className="section" aria-label="Treasury">
        <p role="alert">{view.message}</p>
        <button type="button" className="action" onClick={() => void load()}>Try again</button>
      </section>
    );
  }

  const { data } = view;
  const { summary } = data;
  const heldText =
    summary.held.length === 0
      ? "No shares held"
      : summary.held.map((token) => `${trimmed(token.shares)} ${token.symbol}`).join(", ");
  const heldNote = summary.held.some((token) => token.value === null) ? "A held name has no published value yet." : undefined;
  const vsHold =
    summary.vsHold === null
      ? "Not shown"
      : `${summary.vsHold > 0 ? "+" : ""}${formatUsd(summary.vsHold)}${summary.vsHoldPct === null ? "" : ` (${formatPercent(summary.vsHoldPct)})`}`;

  return (
    <section className="section" aria-labelledby="treasury-heading">
      <h2 id="treasury-heading">Treasury</h2>
      <dl className="stat-row" aria-label="Treasury summary">
        <Tile label="USDC in" value={`${trimmed(summary.usdcIn)} USDC`} />
        <Tile label="USDC out" value={`${trimmed(summary.usdcOut)} USDC`} />
        <Tile label="USDC now" value={`${trimmed(summary.usdcNow)} USDC`} />
        <Tile label="Shares held" value={heldText} note={heldNote} />
        <Tile label="Value now" value={formatUsd(summary.valueNow) ?? "Not shown"} note="At the latest published value" />
        <Tile label="Result vs holding" value={vsHold} />
      </dl>
      <p>{summary.sentence}</p>
      <p className="soft">
        Holding means each deposit put into {data.baselineNames.length === 0 ? "the same names" : data.baselineNames.join(", ")} on the day it
        arrived{data.baselineNames.length > 1 ? ", in equal parts" : ""}. Withdrawals are counted at the value they left. Gas paid on swaps: {trimmed(summary.gasEth)} ETH.
      </p>
      {data.depositNote ? <p className="soft" role="status">{data.depositNote}</p> : null}

      <h3>Money in and out</h3>
      {data.ledger.length === 0 ? (
        <p className="soft">No deposits or withdrawals yet.</p>
      ) : (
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
                <td data-label="Amount" className="num">{trimmed(entry.amount)} {entry.asset}</td>
                <td data-label="Transaction"><TxLink hash={entry.txHash} network={data.network} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <Books data={data} agent={agent} />
    </section>
  );
}

function Books({ data, agent, symbol }: { data: TreasuryResponse; agent: "gap" | "research"; symbol?: string }) {
  const rows = symbol ? data.decisions.filter((row) => row.symbol === symbol) : data.decisions;
  return agent === "gap" ? (
    <GapBook rows={rows} showStock={!symbol} network={data.network} empty="No decisions yet. Press Run." />
  ) : (
    <ResearchBook rows={rows} reports={data.reports} showStock={!symbol} network={data.network} empty="No decisions yet. Press Run." />
  );
}

/** Only the decision books of one agent wallet, optionally for one stock. For the stock page. */
export function AgentBook({ agent, symbol }: { agent: "gap" | "research"; symbol: string }) {
  const { view } = useTreasury(agent);
  if (view.state === "ready") return <Books data={view.data} agent={agent} symbol={symbol} />;
  const note =
    view.state === "loading"
      ? "Reading the book."
      : view.state === "none"
        ? `No ${agent} agent wallet yet. Create one on the agent's page.`
        : view.message;
  return agent === "gap" ? (
    <GapBook rows={[]} showStock={false} empty={note} />
  ) : (
    <ResearchBook rows={[]} reports={{}} showStock={false} empty={note} />
  );
}
