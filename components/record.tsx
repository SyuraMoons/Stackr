import Link from "next/link";
import type { ReactNode } from "react";
import type { AgentDef } from "@/lib/agents";
import {
  decisionTone,
  decisionWord,
  formatGap,
  formatPercent,
  formatPrice,
  formatScore,
  formatPriceShort,
  gapStatus,
  formatTime,
  publishedIsStale,
  truncateHash,
  txUrl,
} from "@/lib/format";
import type { DecisionRow, ResearchRow } from "@/lib/types";
import { StockLogo, StockName, StockTag } from "@/components/stock-icons";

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
        trail={[{ label: "Dashboard", href: "/dashboard" }, { label: "Markets", href: "/markets" }, { label: symbol }]}
      />
      <div className="stock-hero">
        <StockLogo symbol={symbol} size="lg" />
        <div>
          <h1>{symbol}</h1>
          <StockName symbol={symbol} />
        </div>
      </div>
      <p className="lede">Its price now, every price check, and what your agents decided about it.</p>
    </header>
  );
}

export function AgentHeading({ agent }: { agent: AgentDef }) {
  return (
    <header className="page-head">
      <Crumbs
        trail={[{ label: "Dashboard", href: "/dashboard" }, { label: "Agents", href: "/agents" }, { label: agent.name }]}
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
                  <StockTag symbol={symbol} showName href={linkNames ? `/stocks/${encodeURIComponent(symbol)}` : undefined} />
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
    if (column === "tx") return rows.some((row) => row.txHash !== null || row.kind === "buy" || row.kind === "sell");
    return true;
  });
}

export function GapBook({
  rows,
  showStock,
  empty,
  truncatedNote,
  network,
  bare = false,
}: {
  rows: DecisionRow[];
  showStock: boolean;
  empty: string;
  truncatedNote?: string | null;
  network?: string;
  /** Only the table, for a history that labels its own groups. */
  bare?: boolean;
}) {
  const shown = visibleColumns(rows, showStock);
  if (bare) {
    return rows.length > 0 ? (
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
                <td key={column} data-label={columnLabel[column]} className={cellClass(column, row.kind)}>
                  <Cell column={column} row={row} linkStock={showStock} network={network} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    ) : (
      <p className="soft">{empty}</p>
    );
  }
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
                    <Cell column={column} row={row} linkStock={showStock} network={network} />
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

export function ResearchBook({
  rows,
  reports,
  empty,
  showStock = true,
  network,
  bare = false,
}: {
  rows: DecisionRow[];
  reports: Record<string, ResearchRow>;
  empty: string;
  showStock?: boolean;
  network?: string;
  /** Only the table, for a history that labels its own groups. */
  bare?: boolean;
}) {
  const Wrapper = bare ? BareWrapper : ResearchSection;
  return (
    <Wrapper>
      {rows.length === 0 ? <p className="soft">{empty}</p> : null}
      {rows.length > 0 ? (
        <table className="ledger">
          <thead>
            <tr>
              <th scope="col">When</th>
              {showStock ? <th scope="col">Stock</th> : null}
              <th scope="col">Decision</th>
              <th scope="col">Proposed</th>
              <th scope="col" className="num">IDS</th>
              <th scope="col" className="num">Premium</th>
              <th scope="col">Why</th>
              <th scope="col">Transaction</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const report = reports[String(row.id)] ?? null;
              return (
                <tr key={row.id}>
                  <td data-label="When">{formatTime(row.recordedAt)}</td>
                  {showStock ? <td data-label="Stock"><StockTag symbol={row.symbol} /></td> : null}
                  <td data-label="Decision" className={`decision ${decisionTone(row.kind)}`}>{decisionWord(row.kind)}</td>
                  <td data-label="Proposed">{report ? decisionWord(report.proposed) : "Not scored"}</td>
                  <td data-label="IDS" className="num">{report ? formatScore(report.ids) : "No score"}</td>
                  <td data-label="Premium" className="num">{formatGap(row.gapBps) ?? "No gap"}</td>
                  <td data-label="Why">
                    {row.reason}
                    {report ? <ReportDetail report={report} /> : null}
                  </td>
                  <td data-label="Transaction">
                    <TxLink hash={row.txHash} pending={row.kind === "buy" || row.kind === "sell"} network={network} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : null}
    </Wrapper>
  );
}

function ResearchSection({ children }: { children: ReactNode }) {
  return (
    <section className="book" aria-labelledby="research-heading">
      <h2 id="research-heading">Research</h2>
      <p className="book-line">This wallet</p>
      {children}
    </section>
  );
}

function BareWrapper({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

/** The scores, every gate with its result, the note, and the filings behind the figures. */
function ReportDetail({ report }: { report: ResearchRow }) {
  return (
    <details>
      <summary>Scores and gates</summary>
      <p className="num">
        FCS {formatScore(report.fcs)} · TCS {formatScore(report.tcs)} · SS {formatScore(report.ss)} · IDS {formatScore(report.ids)} ·
        Coverage {formatPercent(report.coverage) ?? "Unknown"}
      </p>
      <ul>
        {report.gates.map((gate) => (
          <li key={gate.id}>
            {gate.passed ? "Pass" : "Fail"}: {gate.label}. <span className="soft">{gate.detail}</span>
          </li>
        ))}
      </ul>
      {report.thesis ? <p className="soft">Note, written after the decision: {report.thesis}</p> : null}
      {report.filingIds.length > 0 ? <p className="soft num">Filings: {report.filingIds.join(", ")}</p> : null}
    </details>
  );
}

export function UnknownSymbol({ symbol }: { symbol: string }) {
  return (
    <section className="card prompt">
      <h1>{symbol}</h1>
      <p>{symbol} is not on the watchlist.</p>
      <p>
        <Link href="/dashboard">Back to the dashboard</Link>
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
        <Link href="/dashboard">Back to the dashboard</Link>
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
  network,
}: {
  column: Column;
  row: DecisionRow;
  linkStock: boolean;
  network?: string;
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
  return <TxLink hash={row.txHash} pending={row.kind === "buy" || row.kind === "sell"} network={network} />;
}

/** A hash links only when the log has one. A trade written before its swap lands shows Pending. */
export function TxLink({ hash, pending = false, network }: { hash: string | null; pending?: boolean; network?: string }) {
  if (!hash) return pending ? <span className="soft">Pending</span> : null;
  const href = txUrl(hash, network);
  if (!href) return <span className="hash">{hash}</span>;
  return (
    <a className="hash" href={href} aria-label={`Transaction ${hash}`}>
      {truncateHash(hash)}
    </a>
  );
}
