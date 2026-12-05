import { humanMultiplier } from "./poolMath";

const TOKEN_LIST = "https://api.coinbase.com/v1/tokenized-stocks";

export type PublishedQuote = {
  symbol: string;
  published: number | null;
  updatedAt: string | null;
  contractAddress: string | null;
  multiplier: number | null;
};

type TokenRecord = {
  symbol?: string;
  contract_address?: string;
  nav_price?: number | string;
  nav_price_updated_at?: string;
  multiplier?: number | string;
};

/** Published value from the public token list. `nav_price` is already per token. */
export async function fetchPublished(symbol: string): Promise<PublishedQuote> {
  const record = await findToken(symbol);
  if (!record) {
    return { symbol, published: null, updatedAt: null, contractAddress: null, multiplier: null };
  }
  return {
    symbol,
    published: toNumber(record.nav_price),
    updatedAt: record.nav_price_updated_at ?? null,
    contractAddress: record.contract_address ?? null,
    multiplier: humanMultiplier(record.multiplier),
  };
}

/** The pool reader exists. A failed quote is a missing price, not an unwired reader. */
export function poolReaderIsWired(): boolean {
  return true;
}

async function findToken(symbol: string): Promise<TokenRecord | null> {
  let pageToken: string | undefined;
  for (let page = 0; page < 30; page += 1) {
    const url = new URL(TOKEN_LIST);
    url.searchParams.set("page_size", "100");
    if (pageToken) url.searchParams.set("page_token", pageToken);
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Coinbase token list ${response.status}`);
    }
    const body = (await response.json()) as {
      tokens?: TokenRecord[];
      next_page_token?: string;
    };
    const match = body.tokens?.find((token) => token.symbol === symbol);
    if (match) return match;
    if (!body.next_page_token) return null;
    pageToken = body.next_page_token;
  }
  return null;
}

function toNumber(value: number | string | undefined): number | null {
  if (value === undefined) return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}
