"use client";

import { useEffect, useRef, useState } from "react";
import type { BookLevel } from "@/lib/bookMath";

type BookBody = {
  symbol: string;
  mid: number;
  feeBps: number;
  asks: BookLevel[];
  bids: BookLevel[];
  published: number | null;
  gapBps: number | null;
  readAt: string;
};

const REFRESH_MS = 5_000;

/** Rows per side: 12 beside the chart, fewer once the book stacks under it on narrow screens. */
function useRowsPerSide(): number {
  const [rows, setRows] = useState(12);
  useEffect(() => {
    const phone = window.matchMedia("(max-width: 640px)");
    const stacked = window.matchMedia("(max-width: 900px)");
    const update = () => setRows(phone.matches ? 6 : stacked.matches ? 8 : 12);
    update();
    phone.addEventListener("change", update);
    stacked.addEventListener("change", update);
    return () => {
      phone.removeEventListener("change", update);
      stacked.removeEventListener("change", update);
    };
  }, []);
  return rows;
}

function money(value: number): string {
  return value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function shares(value: number): string {
  return value >= 100 ? value.toFixed(1) : value.toFixed(3);
}

function compactUsd(value: number): string {
  return value >= 1000 ? `${(value / 1000).toFixed(1)}k` : value.toFixed(0);
}

/** The pool's liquidity as an exchange-style order book: asks above the price, bids below it. */
export function OrderBook({ symbol }: { symbol: string }) {
  const [book, setBook] = useState<BookBody | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const lastMid = useRef<number | null>(null);
  const [tick, setTick] = useState<"up" | "down" | null>(null);
  const rows = useRowsPerSide();

  useEffect(() => {
    let alive = true;
    setBook(null);
    setError(null);
    const load = () => {
      if (document.visibilityState === "hidden") return;
      fetch(`/api/market/book?symbol=${encodeURIComponent(symbol)}`, { cache: "no-store" })
        .then(async (r) => {
          const body = await r.json();
          if (!r.ok) throw new Error(body.error ?? "Could not read the order book.");
          return body as BookBody;
        })
        .then((body) => {
          if (!alive) return;
          const before = lastMid.current;
          lastMid.current = body.mid;
          setTick(before === null || body.mid === before ? null : body.mid > before ? "up" : "down");
          setBook(body);
          setError(null);
          setNow(Date.now());
        })
        .catch((cause) => {
          if (alive) setError(cause instanceof Error ? cause.message : "Could not read the order book.");
        });
    };
    load();
    const poll = setInterval(load, REFRESH_MS);
    const clock = setInterval(() => setNow(Date.now()), 1000);
    document.addEventListener("visibilitychange", load);
    return () => {
      alive = false;
      clearInterval(poll);
      clearInterval(clock);
      document.removeEventListener("visibilitychange", load);
    };
  }, [symbol]);

  const asks = book ? book.asks.slice(0, rows) : [];
  const bids = book ? book.bids.slice(0, rows) : [];
  const deepest = Math.max(asks.at(-1)?.cumUsd ?? 0, bids.at(-1)?.cumUsd ?? 0, 1);
  const age = book ? Math.max(0, Math.round((now - Date.parse(book.readAt)) / 1000)) : 0;

  return (
    <section className="panel order-book" aria-label={`${symbol} order book`}>
      <div className="panel-head">
        <h2>Order book</h2>
        <span className="muted">{book ? `Updated ${age}s ago` : "Live"}</span>
      </div>
      {error && !book ? (
        <p className="stock-chart-empty muted" role="alert">{error}</p>
      ) : !book ? (
        <p className="stock-chart-empty muted">Reading the pool…</p>
      ) : (
        <>
          <div className="book-cols" aria-hidden="true">
            <span>Price (USDC)</span>
            <span>Shares</span>
            <span>Total ($)</span>
          </div>
          <ol className="book-side book-asks" aria-label="Sell orders">
            {[...asks].reverse().map((level) => (
              <BookRow key={`a${level.price}`} level={level} deepest={deepest} side="ask" />
            ))}
          </ol>
          <div className="book-mid">
            <strong className={tick ? `book-mid-${tick}` : undefined}>${money(book.mid)}</strong>
            <span className="muted">
              {book.published !== null ? `Published $${money(book.published)}` : "No published price"}
              {book.gapBps !== null ? ` · ${book.gapBps > 0 ? "+" : ""}${(book.gapBps / 100).toFixed(2)}%` : ""}
            </span>
          </div>
          <ol className="book-side book-bids" aria-label="Buy orders">
            {bids.map((level) => (
              <BookRow key={`b${level.price}`} level={level} deepest={deepest} side="bid" />
            ))}
          </ol>
          {error ? <p className="stock-chart-note muted" role="alert">Showing the last read. {error}</p> : null}
          <p className="stock-chart-note muted">
            Pool liquidity on Base, one level per 0.1% price step. Prices include the {(book.feeBps / 100).toFixed(2)}% pool fee. A trade takes the nearest levels first.
          </p>
        </>
      )}
    </section>
  );
}

function BookRow({ level, deepest, side }: { level: BookLevel; deepest: number; side: "ask" | "bid" }) {
  return (
    <li className={`book-row book-${side}`}>
      <span className="book-depth" style={{ width: `${Math.min(100, (level.cumUsd / deepest) * 100)}%` }} aria-hidden="true" />
      <span className="book-price">{money(level.price)}</span>
      <span>{shares(level.shares)}</span>
      <span>{compactUsd(level.usd)}</span>
    </li>
  );
}
