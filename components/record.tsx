import Link from "next/link";
import type { AgentDef } from "@/lib/agents";
import {
  decisionTone,
  decisionWord,
  formatGap,
  formatPrice,
  formatPriceShort,
  gapStatus,
  formatTime,
  publishedIsStale,
  truncateHash,
  txUrl,
} from "@/lib/format";
import type { DecisionRow } from "@/lib/types";

export function Crumbs({ trail }: { trail: { label: string; href?: string }[] }) {
  return (
    <nav className="crumbs" aria-label="Breadcrumb">
      <ol>
        {trail.map((item, index) => (
          <li key={item.label} aria-current={index === trail.length - 1 ? "page" : undefined}>
            {item.href ? <Link href={item.href}>{item.label}</Link> : item.label}
          </li>
        ))}
      </ol>
    </nav>
  );
}

export function StockHeading({ symbol }: { symbol: string }) {
  return (
    <header className="page-head">
      <Crumbs
        trail={[{ label: "Dashboard", href: "/" }, { label: "Markets", href: "/#markets" }, { label: symbol }]}
      />
      <h1>{symbol}</h1>
      <p className="lede">Gap history and the research book for this name.</p>
    </header>
  );
}

export function AgentHeading({ agent }: { agent: AgentDef }) {
  return (
    <header className="page-head">
      <Crumbs
        trail={[{ label: "Dashboard", href: "/" }, { label: "Agents", href: "/#agents" }, { label: agent.name }]}
      />
      <h1>{agent.name}</h1>
      <p className="lede">{agent.summary}</p>
    </header>
  );
}

export function MarketTable({
  symbols,
  latest,
  poolUnwired,
  minGapBps,
  linkNames = true,
}: {
  symbols: string[];
  latest: Map<string, DecisionRow>;
  poolUnwired: boolean;
  minGapBps: number;
  linkNames?: boolean;
}) {
  return (
    <section className="section" id="markets" aria-labelledby="markets-heading">
      <h2 id="markets-heading">Markets</h2>
      <table className="ledger market-table">
        <thead>
          <tr>
            <th scope="col">Symbol</th>
            <th scope="col" className="num">Published value</th>
            <th scope="col" className="num">Pool price</th>
            <th scope="col" className="num">Gap</th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>
          {symbols.map((symbol) => {
            const row = latest.get(symbol) ?? null;
            const published = row ? formatPriceShort(row.published) : null;
            const pool = row ? formatPriceShort(row.pool) : null;
            return (
              <tr key={symbol}>
                <td data-label="Symbol" className="symbol">
                  {linkNames ? <Link href={`/stocks/${encodeURIComponent(symbol)}`}>{symbol}</Link> : symbol}
                </td>
                <td data-label="Published value" className="num" title={row ? (formatPrice(row.published) ?? undefined) : undefined}>
                  {published ?? "No published value"}
                </td>
                <td data-label="Pool price" className="num" title={row ? (formatPrice(row.pool) ?? undefined) : undefined}>
                  {pool ?? (poolUnwired ? "Pool price not wired" : "No pool price")}
                </td>
                <td data-label="Gap" className="num">
                  {row ? (formatGap(row.gapBps) ?? "No gap") : "No gap"}
                </td>
                <td data-label="Status">{gapStatus(row, minGapBps)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

const columns = [
  "when",
  "stock",
  "decision",
  "published",
  "pool",
  "gap",
  "why",
  "tx",
] as const;

type Column = (typeof columns)[number];

const columnLabel: Record<Column, string> = {
  when: "When",
  stock: "Stock",
  decision: "Decision",
  published: "Published value",
  pool: "Pool price",
  gap: "Gap",
  why: "Why",
  tx: "Transaction",
};

function visibleColumns(rows: DecisionRow[], showStock: boolean): Column[] {
  return columns.filter((column) => {
    if (column === "stock") return showStock;
    if (column === "published") return rows.some((row) => row.published !== null);
    if (column === "pool") return rows.some((row) => row.pool !== null);
    if (column === "gap") return rows.some((row) => row.gapBps !== null);
    if (column === "tx") return rows.some((row) => row.txHash !== null);
    return true;
  });
}

export function GapBook({
  rows,
  showStock,
  empty,
  truncatedNote,
}: {
  rows: DecisionRow[];
  showStock: boolean;
  empty: string;
  truncatedNote?: string | null;
}) {
  const shown = visibleColumns(rows, showStock);
  return (
    <section className="book" aria-labelledby="gap-heading">
      <h2 id="gap-heading">Gap</h2>
      <p className="book-line">This wallet</p>
      {rows.length === 0 && empty ? <p className="soft">{empty}</p> : null}
      {truncatedNote ? <p className="soft">{truncatedNote}</p> : null}
      {rows.length > 0 ? (
        <table className="ledger">
          <thead>
            <tr>
              {shown.map((column) => (
                <th key={column} scope="col" className={isNumeric(column) ? "num" : undefined}>
                  {columnLabel[column]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                {shown.map((column) => (
                  <td
                    key={column}
                    data-label={columnLabel[column]}
                    className={cellClass(column, row.kind)}
                  >
                    <Cell column={column} row={row} linkStock={showStock} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </section>
  );
}

export function ResearchBook() {
  return (
    <section className="book" aria-labelledby="research-heading">
      <h2 id="research-heading">Research</h2>
      <p className="book-line">Paper book</p>
      <p>The research book is specified and not written yet.</p>
    </section>
  );
}

export function UnknownSymbol({ symbol }: { symbol: string }) {
  return (
    <section className="card prompt">
      <h1>{symbol}</h1>
      <p>{symbol} is not on the watchlist.</p>
      <p>
        <Link href="/">Back to the dashboard</Link>
      </p>
    </section>
  );
}

export function UnknownAgent({ id }: { id: string }) {
  return (
    <section className="card prompt">
      <h1>{id || "This agent"}</h1>
      <p>There is no agent with that name. The agents are gap and research.</p>
      <p>
        <Link href="/">Back to the dashboard</Link>
      </p>
    </section>
  );
}

function isNumeric(column: Column): boolean {
  return column === "published" || column === "pool" || column === "gap";
}

function cellClass(column: Column, kind: string): string | undefined {
  if (column === "decision") return `decision ${decisionTone(kind)}`;
  if (isNumeric(column)) return "num";
  return undefined;
}

function Cell({
  column,
  row,
  linkStock,
}: {
  column: Column;
  row: DecisionRow;
  linkStock: boolean;
}) {
  if (column === "when") return formatTime(row.recordedAt);
  if (column === "stock") {
    return linkStock ? (
      <Link href={`/stocks/${encodeURIComponent(row.symbol)}`}>{row.symbol}</Link>
    ) : (
      row.symbol
    );
  }
  if (column === "decision") return decisionWord(row.kind);
  if (column === "published") {
    const price = formatPrice(row.published);
    return (
      <>
        {price ?? "No published value"}
        {publishedIsStale(row.published, row.reason) ? <span className="soft"> Stale</span> : null}
      </>
    );
  }
  if (column === "pool") return formatPrice(row.pool) ?? "No pool price";
  if (column === "gap") return formatGap(row.gapBps);
  if (column === "why") return row.reason;
  return <TxLink hash={row.txHash} />;
}

function TxLink({ hash }: { hash: string | null }) {
  if (!hash) return null;
  const href = txUrl(hash);
  if (!href) return <span className="hash">{hash}</span>;
  return (
    <a className="hash" href={href} aria-label={`Transaction ${hash}`}>
      {truncateHash(hash)}
    </a>
  );
}
