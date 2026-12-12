/**
 * Coinbase's public list of tokenized stocks, trimmed for the Markets board. Read-only: nothing here
 * touches a wallet, and the agents still trade only the watchlist.
 */
import { logoPath } from "./logoProxy";

const TOKEN_LIST = "https://api.coinbase.com/v1/tokenized-stocks";
const PAGE_SIZE = 100;
const MAX_PAGES = 30;
const REQUEST_TIMEOUT_MS = 8_000;
const CACHE_MS = 5 * 60 * 1000;

export type ListedStock = {
  symbol: string;
  name: string;
  iconUrl: string | null;
  contract: string | null;
  isin: string | null;
  /** Tokens minted so far. Null when none have been. */
  supply: number | null;
  firstMint: string | null;
  /** Published value per token. Null when the list carries none. */
  published: number | null;
  publishedAt: string | null;
};

export type ListingSummary = { listed: number; minted: number; priced: number; traded: number };

type Record = {
  symbol?: unknown;
  name?: unknown;
  icon_url?: unknown;
  contract_address?: unknown;
  isin?: unknown;
  total_supply?: unknown;
  first_mint_date?: unknown;
  nav_price?: unknown;
  nav_price_updated_at?: unknown;
};

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);

function positive(value: unknown): number | null {
  const number = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(number) && number > 0 ? number : null;
}

/** One list record as a board row, or null when it has no symbol. */
export function trimRecord(record: Record): ListedStock | null {
  const symbol = text(record.symbol);
  if (!symbol) return null;
  return {
    symbol,
    name: text(record.name) ?? symbol,
    // Served through our own /api/logo, since some networks block Coinbase's image host.
    iconUrl: logoPath(text(record.icon_url)),
    contract: text(record.contract_address),
    isin: text(record.isin),
    supply: positive(record.total_supply),
    firstMint: text(record.first_mint_date),
    published: positive(record.nav_price),
    publishedAt: text(record.nav_price_updated_at),
  };
}

export function summarize(rows: ListedStock[], watchlist: string[]): ListingSummary {
  const traded = new Set(watchlist.map((symbol) => symbol.toLowerCase()));
  return {
    listed: rows.length,
    minted: rows.filter((row) => row.supply !== null).length,
    priced: rows.filter((row) => row.published !== null).length,
    traded: rows.filter((row) => traded.has(row.symbol.toLowerCase())).length,
  };
}

let cached: { at: number; rows: ListedStock[] } | null = null;
/** The last full read, kept past the cache window so a slow or failed refresh never blanks the logos. */
let lastGood: ListedStock[] | null = null;

/** Every listed stock, cached for five minutes. A failed read throws and is not cached. */
export async function fetchListing(nowMs: number = Date.now(), fetcher: typeof fetch = fetch): Promise<ListedStock[]> {
  if (cached && nowMs - cached.at < CACHE_MS) return cached.rows;
  // One read at a time: a slow read that a page stopped waiting for is the one the next view picks up.
  if (!inflight) {
    inflight = readListing(nowMs, fetcher).finally(() => {
      inflight = null;
    });
  }
  return inflight;
}

let inflight: Promise<ListedStock[]> | null = null;

async function readListing(nowMs: number, fetcher: typeof fetch): Promise<ListedStock[]> {
  const rows: ListedStock[] = [];
  const seen = new Set<string>();
  let pageToken: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const url = new URL(TOKEN_LIST);
    url.searchParams.set("page_size", String(PAGE_SIZE));
    if (pageToken) url.searchParams.set("page_token", pageToken);
    const response = await fetcher(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    if (!response.ok) throw new Error(`Coinbase token list ${response.status}`);
    const body = (await response.json()) as { tokens?: Record[]; next_page_token?: string };
    for (const record of body.tokens ?? []) {
      const row = trimRecord(record);
      if (row && !seen.has(row.symbol)) {
        seen.add(row.symbol);
        rows.push(row);
      }
    }
    if (!body.next_page_token) break;
    pageToken = body.next_page_token;
  }
  cached = { at: nowMs, rows };
  lastGood = rows;
  return rows;
}

/** For tests. */
export function clearListingCache(): void {
  cached = null;
  lastGood = null;
  inflight = null;
}

export type StockIcon = { iconUrl: string | null; name: string };
export type StockIconMap = { [symbol: string]: StockIcon };

/**
 * Logo and company name for the given symbols, so any page can show them beside a stock. Icons are
 * decoration: when the list is slow (cold cache) or down, this returns an empty map after `waitMs` and a
 * page renders with monograms. A slow read keeps running and fills the cache for the next view.
 */
export async function stockIcons(
  symbols: string[],
  waitMs: number = 4_000,
  nowMs: number = Date.now(),
  fetcher: typeof fetch = fetch,
): Promise<StockIconMap> {
  const want = new Set(symbols.map((symbol) => symbol.toLowerCase()));
  const pick = (rows: ListedStock[]): StockIconMap => {
    const out: StockIconMap = {};
    for (const row of rows) {
      if (want.has(row.symbol.toLowerCase())) out[row.symbol] = { iconUrl: row.iconUrl, name: row.name };
    }
    return out;
  };
  // Logos from the last good read beat monograms while a refresh is slow or down.
  const stale = () => (lastGood ? pick(lastGood) : ({} as StockIconMap));
  const read = fetchListing(nowMs, fetcher).then(pick, stale);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<StockIconMap>((resolve) => {
    timer = setTimeout(() => resolve(stale()), waitMs);
  });
  try {
    return await Promise.race([read, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
