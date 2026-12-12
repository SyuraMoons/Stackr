"use client";

import Link from "next/link";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import {
  FIRST_DIR,
  matchesFilter,
  matchesQuery,
  pageWindow,
  sortRows,
  type BoardFilter,
  type BoardSort,
  type SortState,
} from "@/lib/board";
import { formatDay, formatPrice, formatPriceShort, formatSupply, truncateAddress } from "@/lib/format";
import type { ListedStock, ListingSummary } from "@/lib/listing";
import { StockLogo } from "@/components/stock-icons";

const PAGE_SIZES = [25, 50, 100] as const;

const FILTERS: { key: BoardFilter; label: string; count: (s: ListingSummary) => number }[] = [
  { key: "minted", label: "Minted", count: (s) => s.minted },
  { key: "priced", label: "Published price", count: (s) => s.priced },
  { key: "traded", label: "Agents trade", count: (s) => s.traded },
  { key: "all", label: "All listed", count: (s) => s.listed },
];

const COLUMNS: { key: BoardSort; label: string; numeric?: boolean }[] = [
  { key: "symbol", label: "Stock" },
  { key: "published", label: "Published price", numeric: true },
  { key: "supply", label: "Tokens minted", numeric: true },
  { key: "firstMint", label: "First minted" },
];

/**
 * Every stock Coinbase lists as a token, searchable, filterable, sortable and paged. The rows arrive whole,
 * so every control answers at once. Only the stocks the agents trade link to a page; the rest are for looking.
 */
export function StockBoard({
  rows,
  summary,
  watchlist,
  explorer,
}: {
  rows: ListedStock[];
  summary: ListingSummary;
  watchlist: string[];
  /** Token page base on the chain's explorer, or null when the list's addresses are not this network's. */
  explorer: string | null;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<BoardFilter>("minted");
  const [sort, setSort] = useState<SortState>({ key: "supply", dir: "desc" });
  const [pageSize, setPageSize] = useState<number>(25);
  const [page, setPage] = useState(1);
  const top = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  const search = useRef<HTMLInputElement>(null);

  const traded = useMemo(() => new Set(watchlist.map((symbol) => symbol.toLowerCase())), [watchlist]);
  const deferred = useDeferredValue(query);
  const sorted = useMemo(() => sortRows(rows, sort), [rows, sort]);
  const shown = useMemo(
    () => sorted.filter((row) => matchesFilter(row, filter, traded) && matchesQuery(row, deferred)),
    [sorted, filter, traded, deferred],
  );

  const pages = Math.max(1, Math.ceil(shown.length / pageSize));
  const current = Math.min(page, pages);
  const first = (current - 1) * pageSize;
  const pageRows = shown.slice(first, first + pageSize);

  // Bring the top of the board into view after a page change, but not on first load.
  useEffect(() => {
    if (!moved.current) return;
    top.current?.scrollIntoView({ block: "nearest" });
  }, [current, pageSize]);

  // "/" jumps to the search box, as on most listings, unless the visitor is already typing somewhere.
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const typing = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable);
      if (event.key === "/" && !typing && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        search.current?.focus();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function goTo(target: number) {
    moved.current = true;
    setPage(Math.min(Math.max(target, 1), pages));
  }

  function chooseSort(key: BoardSort) {
    setSort((was) => (was.key === key ? { key, dir: was.dir === "asc" ? "desc" : "asc" } : { key, dir: FIRST_DIR[key] }));
    setPage(1);
  }

  function reset() {
    setQuery("");
    setFilter("all");
    setPage(1);
    search.current?.focus();
  }

  const filtering = query.trim() !== "" || filter !== "minted";

  return (
    <section className="panel stock-board" aria-labelledby="board-heading">
      <div className="panel-head">
        <h2 id="board-heading">All tokenized stocks</h2>
        <p className="soft">Everything Coinbase lists. The agents trade only the ones marked “Agents trade”.</p>
      </div>

      <div className="board-filters" role="radiogroup" aria-label="Show">
        {FILTERS.map(({ key, label, count }) => (
          <button
            key={key}
            type="button"
            role="radio"
            aria-checked={filter === key}
            className="board-filter"
            onClick={() => {
              setFilter(key);
              setPage(1);
            }}
          >
            <span className="board-filter-count num">{count(summary)}</span>
            <span>{label}</span>
          </button>
        ))}
      </div>

      <div className="board-controls">
        <label className="board-search">
          <span className="visually-hidden">Search by symbol, company or ISIN</span>
          <input
            ref={search}
            type="search"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(1);
            }}
            placeholder="Search symbol, company or ISIN"
            autoComplete="off"
            spellCheck={false}
          />
          <kbd aria-hidden="true">/</kbd>
        </label>
        <label className="board-select board-sort-mobile">
          <span>Sort by</span>
          <select
            value={`${sort.key}:${sort.dir}`}
            onChange={(event) => {
              const [key, dir] = event.target.value.split(":") as [BoardSort, "asc" | "desc"];
              setSort({ key, dir });
              setPage(1);
            }}
          >
            <option value="supply:desc">Most minted</option>
            <option value="published:desc">Highest price</option>
            <option value="firstMint:desc">Newest</option>
            <option value="symbol:asc">Symbol A–Z</option>
            <option value="name:asc">Company A–Z</option>
          </select>
        </label>
        <label className="board-select">
          <span>Rows</span>
          <select
            value={pageSize}
            onChange={(event) => {
              moved.current = true;
              setPageSize(Number(event.target.value));
              setPage(1);
            }}
          >
            {PAGE_SIZES.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </label>
      </div>

      <p className="soft board-count" role="status" aria-live="polite">
        {shown.length === 0
          ? "No stocks match."
          : `${first + 1}–${first + pageRows.length} of ${shown.length} stock${shown.length === 1 ? "" : "s"}`}
        {filtering && shown.length > 0 ? (
          <>
            {" · "}
            <button type="button" className="board-link" onClick={reset}>
              Clear filters
            </button>
          </>
        ) : null}
      </p>

      <div ref={top} className="board-scroll">
        {shown.length === 0 ? (
          <div className="board-empty">
            <p>
              {query.trim() ? <>Nothing matches “{query.trim()}”.</> : "Nothing in this view yet."}{" "}
              {filter !== "all" ? "It may be listed but not minted yet." : null}
            </p>
            <button type="button" className="tool-button" onClick={reset}>
              Show all listed stocks
            </button>
          </div>
        ) : (
          <table className="ledger board-table">
            <thead>
              <tr>
                {COLUMNS.map(({ key, label, numeric }) => (
                  <th
                    key={key}
                    scope="col"
                    className={numeric ? "num" : undefined}
                    aria-sort={sort.key === key ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
                  >
                    <button type="button" className="board-sort" onClick={() => chooseSort(key)}>
                      {label}
                      <span aria-hidden="true" className="board-arrow">
                        {sort.key === key ? (sort.dir === "asc" ? "↑" : "↓") : "↕"}
                      </span>
                    </button>
                  </th>
                ))}
                <th scope="col">Status</th>
                <th scope="col">Token contract</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((row) => (
                <BoardRow key={row.symbol} row={row} agentsTrade={traded.has(row.symbol.toLowerCase())} explorer={explorer} />
              ))}
            </tbody>
          </table>
        )}
      </div>

      {pages > 1 ? (
        <nav className="board-pager" aria-label="Stock list pages">
          <button type="button" className="tool-button" onClick={() => goTo(current - 1)} disabled={current === 1}>
            ‹ Previous
          </button>
          <ol className="board-pages">
            {pageWindow(current, pages).map((n, index) =>
              n === null ? (
                <li key={`gap-${index}`} aria-hidden="true" className="board-gap">
                  …
                </li>
              ) : (
                <li key={n}>
                  <button
                    type="button"
                    className="board-page"
                    aria-label={`Page ${n}`}
                    aria-current={n === current ? "page" : undefined}
                    onClick={() => goTo(n)}
                  >
                    {n}
                  </button>
                </li>
              ),
            )}
          </ol>
          <button type="button" className="tool-button" onClick={() => goTo(current + 1)} disabled={current === pages}>
            Next ›
          </button>
        </nav>
      ) : null}
    </section>
  );
}

function BoardRow({ row, agentsTrade, explorer }: { row: ListedStock; agentsTrade: boolean; explorer: string | null }) {
  const price = formatPriceShort(row.published);
  const supply = formatSupply(row.supply);
  const day = formatDay(row.firstMint);
  return (
    <tr className={agentsTrade ? "board-row-traded" : undefined}>
      <td className="board-stock" data-label="Stock">
        <StockLogo symbol={row.symbol} size="md" url={row.iconUrl} />
        <span className="board-names">
          <strong className="symbol">
            {agentsTrade ? <Link href={`/stocks/${encodeURIComponent(row.symbol)}`}>{row.symbol}</Link> : row.symbol}
          </strong>
          <span className="soft">{row.name}</span>
        </span>
      </td>
      <td className="num" data-label="Published price" title={row.published !== null ? (formatPrice(row.published) ?? undefined) : undefined}>
        {price ? `$${price}` : <span className="soft">No published value</span>}
      </td>
      <td className="num" data-label="Tokens minted">
        {supply ?? <span className="soft">Not minted yet</span>}
      </td>
      <td className="num" data-label="First minted">
        {day ?? <span className="soft">Not minted yet</span>}
      </td>
      <td data-label="Status">
        {agentsTrade ? <span className="verdict verdict-buy">Agents trade</span> : <span className="verdict">{row.supply !== null ? "Minted" : "Listed"}</span>}
      </td>
      <td data-label="Token contract">
        {row.contract ? <Contract address={row.contract} explorer={explorer} /> : <span className="soft">No address</span>}
      </td>
    </tr>
  );
}

/** The company logo, or a monogram tile when there is none or it fails to load. */
function Contract({ address, explorer }: { address: string; explorer: string | null }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }

  return (
    <span className="board-contract">
      {explorer ? (
        <a className="num" href={`${explorer}${address}`} target="_blank" rel="noopener noreferrer" title={address}>
          {truncateAddress(address)}
        </a>
      ) : (
        <span className="num" title={address}>
          {truncateAddress(address)}
        </span>
      )}
      <button type="button" className="board-link" onClick={copy} aria-label={`Copy contract address ${address}`}>
        {copied ? "Copied" : "Copy"}
      </button>
    </span>
  );
}
