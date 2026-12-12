import { formatUnits } from "viem";
import { STOCK_TOKEN_DECIMALS, USDC_DECIMALS } from "./network";
import type { FillRow, LedgerRow } from "./types";

/** One stock the wallet holds now, with what it cost and what it is worth. Dollars are numbers; token counts are strings. */
export type Position = {
  symbol: string;
  /** Exact token amount held (the amount a withdrawal sends). */
  tokens: string;
  /** What a wallet shows as shares. Falls back to `tokens` when the token has no UI balance. */
  shares: string;
  /** USDC per share paid on average, or null when the cost cannot be known. */
  avgCost: number | null;
  costBasis: number | null;
  priceNow: number | null;
  value: number | null;
  unrealized: number | null;
  unrealizedPct: number | null;
  /** Profit already locked in by sells, in dollars. Null when a cost is unknown. */
  realized: number | null;
  /** When the last buy or sell filled, or null if the position came in by deposit only. */
  lastTradeAt: string | null;
};

export type PositionInput = {
  fills: FillRow[];
  ledger: LedgerRow[];
  balances: { symbol: string; raw: bigint; shares: string | null }[];
  /** Token address (lowercase) to symbol. */
  symbolByToken: Record<string, string>;
  /** Published value per token at or around a time, or null when none was logged. */
  publishedAt: (symbol: string, iso: string) => number | null;
  publishedNow: Record<string, number | null>;
};

type Event =
  | { at: string; order: number; kind: "buy"; tokens: bigint; usdc: bigint }
  | { at: string; order: number; kind: "sell"; tokens: bigint; usdc: bigint }
  | { at: string; order: number; kind: "in"; tokens: bigint; iso: string }
  | { at: string; order: number; kind: "out"; tokens: bigint };

const usd = (raw: bigint) => Number(formatUnits(raw, USDC_DECIMALS));
const count = (raw: bigint) => Number(formatUnits(raw, STOCK_TOKEN_DECIMALS));

/**
 * What the wallet holds and what each holding cost, by replaying its recorded events in order:
 * a buy adds tokens and the USDC paid, a sell removes tokens at the running average cost, stock
 * deposited counts at the published value of that day, stock withdrawn leaves at the average cost.
 * The balance on chain is the truth for how much is held. When the replay cannot account for that
 * balance, or a deposit has no logged price, the cost is null: it is never guessed.
 */
export function computePositions(input: PositionInput): Position[] {
  const positions: Position[] = [];

  for (const held of input.balances) {
    if (held.raw <= 0n) continue;
    const events: Event[] = [];
    for (const fill of input.fills) {
      if (fill.symbol !== held.symbol) continue;
      events.push({ at: fill.recordedAt, order: fill.id, kind: fill.side, tokens: fill.tokenAmount, usdc: fill.usdcAmount });
    }
    for (const entry of input.ledger) {
      if (entry.token === null || entry.token === "eth" || input.symbolByToken[entry.token] !== held.symbol) continue;
      events.push(
        entry.kind === "deposit"
          ? { at: entry.recordedAt, order: entry.id, kind: "in", tokens: entry.amount, iso: entry.recordedAt }
          : { at: entry.recordedAt, order: entry.id, kind: "out", tokens: entry.amount },
      );
    }
    events.sort((a, b) => a.at.localeCompare(b.at) || a.order - b.order);

    let tokens = 0n;
    let cost = 0; // dollars paid for the tokens still held
    let realized: number | null = 0;
    let known = true;
    let lastTradeAt: string | null = null;
    for (const event of events) {
      if (event.kind === "buy") {
        tokens += event.tokens;
        cost += usd(event.usdc);
        lastTradeAt = event.at;
      } else if (event.kind === "in") {
        const price = input.publishedAt(held.symbol, event.iso);
        tokens += event.tokens;
        if (price === null || !(price > 0)) known = false;
        else cost += count(event.tokens) * price;
      } else {
        const removed = event.tokens > tokens ? tokens : event.tokens;
        const share = tokens > 0n ? Number(removed) / Number(tokens) : 0;
        const costOut = cost * share;
        cost -= costOut;
        tokens -= removed;
        if (event.kind === "sell") {
          lastTradeAt = event.at;
          if (realized !== null) realized += usd(event.usdc) - costOut;
        }
      }
    }

    // The replay has to land on what the chain holds, or something moved that the log never saw.
    if (tokens !== held.raw) known = false;

    const heldCount = count(held.raw);
    const priceNow = input.publishedNow[held.symbol] ?? null;
    const value = priceNow === null ? null : heldCount * priceNow;
    const costBasis = known ? cost : null;
    const unrealized = value !== null && costBasis !== null ? value - costBasis : null;
    positions.push({
      symbol: held.symbol,
      tokens: formatUnits(held.raw, STOCK_TOKEN_DECIMALS),
      shares: held.shares ?? formatUnits(held.raw, STOCK_TOKEN_DECIMALS),
      avgCost: costBasis !== null && heldCount > 0 ? costBasis / heldCount : null,
      costBasis,
      priceNow,
      value,
      unrealized,
      unrealizedPct: unrealized !== null && costBasis !== null && costBasis > 0 ? unrealized / costBasis : null,
      realized: known ? realized : null,
      lastTradeAt,
    });
  }
  return positions;
}
