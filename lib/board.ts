import type { ListedStock } from "./listing";

export type BoardFilter = "minted" | "priced" | "traded" | "all";
export type BoardSort = "symbol" | "name" | "published" | "supply" | "firstMint";
export type SortState = { key: BoardSort; dir: "asc" | "desc" };

/** The direction a column starts in the first time it is chosen: text A to Z, numbers and dates largest or newest first. */
export const FIRST_DIR: Record<BoardSort, "asc" | "desc"> = {
  symbol: "asc",
  name: "asc",
  published: "desc",
  supply: "desc",
  firstMint: "desc",
};

export function matchesFilter(row: ListedStock, filter: BoardFilter, traded: ReadonlySet<string>): boolean {
  if (filter === "minted") return row.supply !== null;
  if (filter === "priced") return row.published !== null;
  if (filter === "traded") return traded.has(row.symbol.toLowerCase());
  return true;
}

/** Every word typed must appear in the symbol, company name or ISIN. */
export function matchesQuery(row: ListedStock, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const hay = `${row.symbol} ${row.name} ${row.isin ?? ""}`.toLowerCase();
  return words.every((word) => hay.includes(word));
}

function compare(a: ListedStock, b: ListedStock, key: BoardSort): number {
  if (key === "symbol") return a.symbol.localeCompare(b.symbol, "en");
  if (key === "name") return a.name.localeCompare(b.name, "en");
  if (key === "firstMint") return Date.parse(a.firstMint ?? "") - Date.parse(b.firstMint ?? "");
  return (a[key] ?? 0) - (b[key] ?? 0);
}

/** Missing values always sort last, whichever way the column runs. Ties fall back to the symbol. */
export function sortRows(rows: ListedStock[], { key, dir }: SortState): ListedStock[] {
  const missing = (row: ListedStock) =>
    key === "published" ? row.published === null : key === "supply" ? row.supply === null : key === "firstMint" ? Number.isNaN(Date.parse(row.firstMint ?? "")) : false;
  const sign = dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const gone = Number(missing(a)) - Number(missing(b));
    if (gone !== 0) return gone;
    const diff = missing(a) ? 0 : compare(a, b, key) * sign;
    return diff !== 0 ? diff : a.symbol.localeCompare(b.symbol, "en");
  });
}

/** Page numbers to show with gaps as null, e.g. 1 … 4 5 6 … 20. */
export function pageWindow(page: number, pages: number): (number | null)[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  const out: (number | null)[] = [1];
  const from = Math.max(2, Math.min(page - 1, pages - 4));
  const to = Math.min(pages - 1, Math.max(page + 1, 5));
  if (from > 2) out.push(null);
  for (let n = from; n <= to; n += 1) out.push(n);
  if (to < pages - 1) out.push(null);
  out.push(pages);
  return out;
}
