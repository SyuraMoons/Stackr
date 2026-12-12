"use client";

import type { TreasuryView } from "@/components/treasury";
import { formatPercent, formatPrice, formatTime, formatUsd } from "@/lib/format";
import { StockTag } from "@/components/stock-icons";
import type { Position } from "@/lib/positions";

type Slice = { name: string; note: string; value: number | null; stock?: boolean };

/** Colours for the slices, in order. Every slice is also named with its amount, so colour is never the only cue. */
const SWATCHES = ["var(--slice-1)", "var(--slice-2)", "var(--slice-3)", "var(--slice-4)", "var(--slice-5)"];

function amount(value: string, digits: number): string {
  const number = Number(value);
  return Number.isFinite(number) ? number.toLocaleString("en-US", { maximumFractionDigits: digits }) : value;
}

function signedUsd(value: number): string {
  return `${value > 0 ? "+" : ""}${formatUsd(value)}`;
}

/** Profit or loss on one line, with an arrow so colour is never the only cue. */
export function Pnl({ amount, pct }: { amount: number | null; pct: number | null }) {
  if (amount === null) return <span className="soft">Not known</span>;
  const tone = Math.abs(amount) < 0.005 ? "flat" : amount > 0 ? "up" : "down";
  return (
    <span className={`figure-profit figure-${tone}`}>
      {tone === "up" ? "▲ " : tone === "down" ? "▼ " : ""}
      {signedUsd(amount)}
      {pct !== null ? ` (${pct > 0 ? "+" : ""}${formatPercent(pct)})` : ""}
    </span>
  );
}

/** The stocks held now: shares, average cost, price, value and profit. Shared by the agent page and the dashboard. */
export function PositionsTable({ positions, agent }: { positions: Position[]; agent?: string }) {
  return (
    <table className="ledger positions">
      <thead>
        <tr>
          {agent ? <th scope="col">Agent</th> : null}
          <th scope="col">Stock</th>
          <th scope="col" className="num">Shares</th>
          <th scope="col" className="num">Avg cost</th>
          <th scope="col" className="num">Price</th>
          <th scope="col" className="num">Value</th>
          <th scope="col">Profit / loss</th>
          <th scope="col">Last trade</th>
        </tr>
      </thead>
      <tbody>
        {positions.map((position) => (
          <tr key={position.symbol}>
            {agent ? <td data-label="Agent">{agent}</td> : null}
            <td data-label="Stock">
              <StockTag symbol={position.symbol} strong />
            </td>
            <td data-label="Shares" className="num">{amount(position.shares, 6)}</td>
            <td data-label="Avg cost" className="num">{position.avgCost === null ? <span className="soft">Not known</span> : formatPrice(position.avgCost)}</td>
            <td data-label="Price" className="num">{position.priceNow === null ? <span className="soft">No price</span> : formatPrice(position.priceNow)}</td>
            <td data-label="Value" className="num">{formatUsd(position.value) ?? <span className="soft">No price</span>}</td>
            <td data-label="Profit / loss" className="num">
              <Pnl amount={position.unrealized} pct={position.unrealizedPct} />
            </td>
            <td data-label="Last trade">{position.lastTradeAt ? formatTime(position.lastTradeAt) : <span className="soft">Sent in</span>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * Where the agent's money sits now: cash and each stock it holds, by value, as one bar and a list.
 * ETH for gas is shown apart, because it pays for trades and is not part of the treasury.
 */
export function Allocation({
  treasury,
  eth,
  lowGas,
  minGasEth,
}: {
  treasury: TreasuryView;
  eth: string;
  lowGas: boolean;
  minGasEth: number;
}) {
  if (treasury.state !== "ready") {
    return (
      <section className="panel" aria-labelledby="allocation-heading">
        <div className="panel-head">
          <h2 id="allocation-heading">Positions and cash</h2>
        </div>
        <p className={treasury.state === "error" ? "" : "soft"} role={treasury.state === "error" ? "alert" : "status"}>
          {treasury.state === "error" ? treasury.message : "Reading balances."}
        </p>
      </section>
    );
  }

  const { summary, positions, decisions } = treasury.data;
  const lastReason = decisions[0]?.reason ?? null;
  const slices: Slice[] = [
    { name: "USDC", note: "Cash, ready to buy", value: Number(summary.usdcNow) },
    ...summary.held.map((token) => ({
      name: token.symbol,
      stock: true,
      note: `${amount(token.shares, 6)} shares`,
      value: token.value,
    })),
  ];
  const known = slices.every((slice) => slice.value !== null);
  const total = known ? slices.reduce((sum, slice) => sum + (slice.value ?? 0), 0) : 0;
  const share = (slice: Slice) => (known && total > 0 ? (slice.value ?? 0) / total : null);
  const shown = slices.filter((slice) => slice.value === null || slice.value > 0.004 || slice.name === "USDC");

  return (
    <section className="panel" aria-labelledby="allocation-heading">
      <div className="panel-head">
        <h2 id="allocation-heading">Positions and cash</h2>
        <p className="soft">
          {summary.held.length === 0 ? "All in cash right now." : `Cash and ${summary.held.length} stock${summary.held.length === 1 ? "" : "s"}`}
        </p>
      </div>

      {positions.length > 0 ? (
        <PositionsTable positions={positions} />
      ) : (
        <p className="soft" role="status">
          No stocks held, so it is all in cash.
          {lastReason ? ` Last check: ${lastReason}${/[.!?]$/.test(lastReason) ? "" : "."}` : " It has not checked the market yet."}
        </p>
      )}

      {known && total > 0 ? (
        <div className="alloc-bar" aria-hidden="true">
          {shown.map((slice, index) => (
            <span
              key={slice.name}
              style={{ flexGrow: Math.max(share(slice) ?? 0, 0.005), background: SWATCHES[index % SWATCHES.length] }}
            />
          ))}
        </div>
      ) : null}

      <ul className="alloc-list">
        {shown.map((slice, index) => {
          const fraction = share(slice);
          return (
            <li key={slice.name}>
              <span className="swatch" style={{ background: SWATCHES[index % SWATCHES.length] }} aria-hidden="true" />
              <span className="alloc-name">
                {slice.stock ? <StockTag symbol={slice.name} strong /> : <strong>{slice.name}</strong>}
                <span className="soft">{slice.note}</span>
              </span>
              <span className="alloc-value num">
                <strong>{formatUsd(slice.value) ?? "No price yet"}</strong>
                {fraction !== null ? <span className="soft">{Math.round(fraction * 100)}%</span> : null}
              </span>
            </li>
          );
        })}
      </ul>

      <p className={`alloc-gas${lowGas ? " alloc-gas-low" : ""}`}>
        <span className="soft">ETH for gas</span> <span className="num">{amount(eth, 6)}</span>{" "}
        <span className={lowGas ? "" : "soft"}>{lowGas ? `· below the ${minGasEth} needed to trade` : "· enough to trade"}</span>
      </p>
      {!known ? <p className="soft">A stock it holds has no published price yet, so shares are shown without a value.</p> : null}
    </section>
  );
}
