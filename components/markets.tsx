import Link from "next/link";
import { formatPrice, formatPriceShort, formatTime, gapProgress, gapStatus } from "@/lib/format";
import type { DecisionRow } from "@/lib/types";
import { StockTag } from "@/components/stock-icons";

/** One card per stock: the published price, the pool price, and how close the gap is to the trading threshold. */
export function MarketCards({
  symbols,
  latest,
  poolUnwired,
  minGapBps,
  link = true,
}: {
  symbols: string[];
  latest: Map<string, DecisionRow>;
  poolUnwired: boolean;
  minGapBps: number;
  link?: boolean;
}) {
  return (
    <ul className="market-cards">
      {symbols.map((symbol) => {
        const row = latest.get(symbol) ?? null;
        const progress = gapProgress(row?.gapBps ?? null, minGapBps);
        const status = gapStatus(row, minGapBps);
        const hit = status === "Above threshold";
        const direction = row?.gapBps == null ? null : row.gapBps < 0 ? "Pool below published" : "Pool above published";
        return (
          <li key={symbol} className="market-card">
            <div className="market-card-head">
              <strong className="market-symbol">
                <StockTag symbol={symbol} size="md" showName href={link ? `/stocks/${encodeURIComponent(symbol)}` : undefined} />
              </strong>
              <span className={`verdict${hit ? " verdict-buy" : ""}`}>{hit ? "Tradeable gap" : status === "Below threshold" ? "Too small to trade" : status}</span>
            </div>
            <p className="soft market-sub">Published price</p>
            <p className="market-price num" title={row ? (formatPrice(row.published) ?? undefined) : undefined}>
              {row ? (formatPriceShort(row.published) ? `$${formatPriceShort(row.published)}` : "No price") : "No reading"}
            </p>
            <p className="soft market-sub num">
              Pool{" "}
              {row && formatPriceShort(row.pool)
                ? `$${formatPriceShort(row.pool)}`
                : poolUnwired
                  ? "not wired"
                  : "no price"}
            </p>
            <div
              className="thought-meter"
              role="meter"
              aria-label={`${symbol} gap against the ${(minGapBps / 100).toFixed(2)}% minimum`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round((progress ?? 0) * 100)}
              aria-valuetext={status}
            >
              <span style={{ width: `${(progress ?? 0) * 100}%` }} className={hit ? "meter-hit" : undefined} />
            </div>
            <p className="soft market-sub">
              <span className="num">{row?.gapBps == null ? "No gap" : `${(Math.abs(row.gapBps) / 100).toFixed(2)}%`}</span> of{" "}
              <span className="num">{(minGapBps / 100).toFixed(2)}%</span> needed
              {direction ? ` · ${direction}` : ""}
            </p>
            {row ? (
              <p className="soft market-time">
                Checked <time dateTime={row.recordedAt}>{formatTime(row.recordedAt)}</time>
              </p>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
