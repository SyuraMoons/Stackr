const TOKEN_LIST = "https://api.coinbase.com/v1/tokenized-stocks";

export type PublishedQuote = {
  symbol: string;
  published: number | null;
  updatedAt: string | null;
  contractAddress: string | null;
};

type TokenRecord = {
  symbol?: string;
  contract_address?: string;
  nav_price?: number | string;
  nav_price_updated_at?: string;
};

/**
 * Published value only. The pool price is a later phase: a thin pool can print
 * a gap that an order cannot capture, and this scaffold does not invent one.
 */
export async function fetchPublished(symbol: string): Promise<PublishedQuote> {
  const record = await findToken(symbol);
  if (!record) {
    return { symbol, published: null, updatedAt: null, contractAddress: null };
  }
  const published = toNumber(record.nav_price);
  return {
    symbol,
    published,
    updatedAt: record.nav_price_updated_at ?? null,
    contractAddress: record.contract_address ?? null,
  };
}

async function findToken(symbol: string): Promise<TokenRecord | null> {
  let pageToken: string | undefined;
  for (let page = 0; page < 8; page += 1) {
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

/** Pool reads land here in phase 1. Returning null forces a refusal. */
export function readPoolPrice(_symbol: string): number | null {
  return null;
}
