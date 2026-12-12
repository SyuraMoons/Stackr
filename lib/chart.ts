import type { CandleRow } from "./db";

export type Bar = { time: string; open: number; high: number; low: number; close: number; volume: number };
export type LivePoint = { time: number; published: number | null; pool: number | null; gapBps: number | null };
export type TradeMark = { time: number; side: "buy" | "sell"; priceUsd: number; usd: number; agent: "gap" | "research" };

/** Daily bars as the chart takes them: oldest first, one per date. */
export function toBars(candles: CandleRow[]): Bar[] {
  const byDate = new Map<string, Bar>();
  for (const c of candles) byDate.set(c.date, { time: c.date, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume });
  return [...byDate.values()].sort((a, b) => a.time.localeCompare(b.time));
}

/** Market checks (any order) as live points: unix seconds, oldest first, one per second. */
export function toLivePoints(rows: { recordedAt: string; published: number | null; pool: number | null; gapBps: number | null }[]): LivePoint[] {
  const bySecond = new Map<number, LivePoint>();
  for (const row of rows) {
    const ms = Date.parse(row.recordedAt);
    if (!Number.isFinite(ms)) continue;
    const time = Math.floor(ms / 1000);
    bySecond.set(time, { time, published: row.published, pool: row.pool, gapBps: row.gapBps });
  }
  return [...bySecond.values()].sort((a, b) => a.time - b.time);
}

/** A fill as a trade: dollars per share and dollars spent or received. Null when it has no shares. */
export function fillToTrade(
  fill: { side: "buy" | "sell"; usdcAmount: bigint; tokenAmount: bigint; recordedAt: string },
  agent: "gap" | "research",
  usdcDecimals: number,
  tokenDecimals: number,
): TradeMark | null {
  const ms = Date.parse(fill.recordedAt);
  const usd = Number(fill.usdcAmount) / 10 ** usdcDecimals;
  const shares = Number(fill.tokenAmount) / 10 ** tokenDecimals;
  if (!Number.isFinite(ms) || !(shares > 0) || !Number.isFinite(usd)) return null;
  return { time: Math.floor(ms / 1000), side: fill.side, priceUsd: usd / shares, usd, agent };
}

/** The date (UTC) a trade falls on, to sit it on a daily bar. */
export function tradeDate(time: number): string {
  return new Date(time * 1000).toISOString().slice(0, 10);
}

/** Moves a trade to the last bar on or before its date, so it always lands on a drawn candle. Null before the first bar. */
export function snapToBar(date: string, barDates: string[]): string | null {
  let found: string | null = null;
  for (const d of barDates) {
    if (d <= date) found = d;
    else break;
  }
  return found;
}

/** Gap in percent for a legend, or null. */
export function gapPercent(gapBps: number | null): string | null {
  return gapBps === null ? null : `${(gapBps / 100).toFixed(2)}%`;
}
