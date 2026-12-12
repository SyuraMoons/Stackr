"use client";

import type { TreasuryView } from "@/components/treasury";
import { formatUsd } from "@/lib/format";
import { StockTag } from "@/components/stock-icons";

type Slice = { name: string; note: string; value: number | null; stock?: boolean };

/** Colours for the slices, in order. Every slice is also named with its amount, so colour is never the only cue. */
const SWATCHES = ["var(--slice-1)", "var(--slice-2)", "var(--slice-3)", "var(--slice-4)", "var(--slice-5)"];

function amount(value: string, digits: number): string {
  const number = Number(value);
  return Number.isFinite(number) ? number.toLocaleString("en-US", { maximumFractionDigits: digits }) : value;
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
          <h2 id="allocation-heading">Where the money is</h2>
        </div>
        <p className={treasury.state === "error" ? "" : "soft"} role={treasury.state === "error" ? "alert" : "status"}>
          {treasury.state === "error" ? treasury.message : "Reading balances."}
        </p>
      </section>
    );
  }

  const { summary } = treasury.data;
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
        <h2 id="allocation-heading">Where the money is</h2>
        <p className="soft">
          {summary.held.length === 0 ? "All in cash right now." : `Cash and ${summary.held.length} stock${summary.held.length === 1 ? "" : "s"}`}
        </p>
      </div>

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
