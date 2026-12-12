"use client";

import Link from "next/link";
import { Pager, ScrollBox, usePaged } from "@/components/pager";
import { formatGap, formatPrice, formatPriceShort, formatTime, gapStatus } from "@/lib/format";
import type { DecisionRow } from "@/lib/types";
import { StockTag } from "@/components/stock-icons";

/** Every price check the worker logged, newest first, a page at a time. One stock when `symbol` is set. */
export function MarketChecks({ symbol, minGapBps }: { symbol?: string; minGapBps: number }) {
  const { view, go, box } = usePaged<{ rows: DecisionRow[] }>(
    (page) => `/api/market?page=${page}${symbol ? `&symbol=${encodeURIComponent(symbol)}` : ""}`,
  );

  return (
    <section className="panel" aria-labelledby="checks-heading">
      <div className="panel-head">
        <h2 id="checks-heading">Price checks</h2>
        <p className="soft">
          {view.state === "ready" && view.data.total > 0
            ? `${view.data.total} check${view.data.total === 1 ? "" : "s"}${symbol ? ` of ${symbol}` : ""}, newest first`
            : "Every check the worker logs"}
        </p>
      </div>
      {view.state === "loading" ? (
        <p className="soft" role="status">
          Reading price checks.
        </p>
      ) : view.state === "error" ? (
        <p role="alert">{view.message}</p>
      ) : view.data.total === 0 ? (
        <p className="soft">No price checks yet. The worker logs one each tick.</p>
      ) : (
        <>
          <ScrollBox boxRef={box} label={`Price checks, page ${view.data.page} of ${view.data.pages}`}>
            <table className="ledger">
              <thead>
                <tr>
                  <th scope="col">When</th>
                  {symbol ? null : <th scope="col">Stock</th>}
                  <th scope="col" className="num">Published</th>
                  <th scope="col" className="num">Pool</th>
                  <th scope="col" className="num">Gap</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {view.data.rows.map((row) => (
                  <tr key={row.id}>
                    <td data-label="When">{formatTime(row.recordedAt)}</td>
                    {symbol ? null : (
                      <td data-label="Stock" className="symbol">
                        <StockTag symbol={row.symbol} href={`/stocks/${encodeURIComponent(row.symbol)}`} />
                      </td>
                    )}
                    <td data-label="Published" className="num" title={formatPrice(row.published) ?? undefined}>
                      {formatPriceShort(row.published) ?? "None"}
                    </td>
                    <td data-label="Pool" className="num" title={formatPrice(row.pool) ?? undefined}>
                      {formatPriceShort(row.pool) ?? "None"}
                    </td>
                    <td data-label="Gap" className="num">
                      {formatGap(row.gapBps) ?? "None"}
                    </td>
                    <td data-label="Status">{gapStatus(row, minGapBps)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollBox>
          <Pager meta={view.data} count={view.data.rows.length} onGo={go} label="Price check pages" />
        </>
      )}
    </section>
  );
}
