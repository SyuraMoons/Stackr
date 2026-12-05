import type { CandleRow } from "../db";

/** Mean of the last `period` values, or null when there are fewer. */
export function sma(values: number[], period: number): number | null {
  if (period <= 0 || values.length < period) return null;
  let sum = 0;
  for (let i = values.length - period; i < values.length; i += 1) sum += values[i];
  return sum / period;
}

/** Exponential moving average series, seeded with the SMA of the first `period` values. Shorter than the input by period - 1. */
export function emaSeries(values: number[], period: number): number[] {
  if (values.length < period) return [];
  const k = 2 / (period + 1);
  let prev = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  const out = [prev];
  for (let i = period; i < values.length; i += 1) {
    prev = values[i] * k + prev * (1 - k);
    out.push(prev);
  }
  return out;
}

/** Wilder's RSI. Needs period + 1 closes. */
export function rsi(closes: number[], period = 14): number | null {
  if (closes.length < period + 1) return null;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i += 1) {
    const change = closes[i] - closes[i - 1];
    if (change >= 0) gain += change;
    else loss -= change;
  }
  let avgGain = gain / period;
  let avgLoss = loss / period;
  for (let i = period + 1; i < closes.length; i += 1) {
    const change = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + Math.max(change, 0)) / period;
    avgLoss = (avgLoss * (period - 1) + Math.max(-change, 0)) / period;
  }
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

export type Macd = { macd: number; signal: number; histogram: number };

/** MACD(fast, slow, signal) at the latest close. Needs slow + signal - 1 closes. */
export function macd(closes: number[], fast = 12, slow = 26, signalPeriod = 9): Macd | null {
  const fastSeries = emaSeries(closes, fast);
  const slowSeries = emaSeries(closes, slow);
  if (slowSeries.length === 0) return null;
  // fastSeries[i] lines up with closes[i + fast - 1], slowSeries[j] with closes[j + slow - 1].
  const offset = slow - fast;
  const line = slowSeries.map((value, j) => fastSeries[j + offset] - value);
  const signalSeries = emaSeries(line, signalPeriod);
  if (signalSeries.length === 0) return null;
  const last = line[line.length - 1];
  const signal = signalSeries[signalSeries.length - 1];
  return { macd: last, signal, histogram: last - signal };
}

/** Wilder's average true range. Needs period + 1 candles. */
export function atr(candles: CandleRow[], period = 14): number | null {
  if (candles.length < period + 1) return null;
  const trueRange: number[] = [];
  for (let i = 1; i < candles.length; i += 1) {
    const { high, low } = candles[i];
    const prevClose = candles[i - 1].close;
    trueRange.push(Math.max(high - low, Math.abs(high - prevClose), Math.abs(low - prevClose)));
  }
  let value = trueRange.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < trueRange.length; i += 1) value = (value * (period - 1) + trueRange[i]) / period;
  return value;
}

/**
 * Where the latest close sits in the range of the 20 sessions before it: 0 at the low, 1 at the high,
 * clamped. Null with fewer than 21 candles, or a flat range.
 */
export function rangePosition(candles: CandleRow[], window = 20): number | null {
  if (candles.length < window + 1) return null;
  const prior = candles.slice(-window - 1, -1);
  const high = Math.max(...prior.map((c) => c.high));
  const low = Math.min(...prior.map((c) => c.low));
  if (!(high > low)) return null;
  const close = candles[candles.length - 1].close;
  return Math.min(1, Math.max(0, (close - low) / (high - low)));
}

/** Latest volume over the mean of the 20 sessions before it. */
export function relativeVolume(candles: CandleRow[], window = 20): number | null {
  if (candles.length < window + 1) return null;
  const prior = candles.slice(-window - 1, -1);
  const mean = prior.reduce((sum, c) => sum + c.volume, 0) / window;
  if (!(mean > 0)) return null;
  return candles[candles.length - 1].volume / mean;
}

export type Technicals = {
  asOf: string;
  close: number;
  previousClose: number | null;
  sma20: number | null;
  sma50: number | null;
  sma200: number | null;
  rsi14: number | null;
  macd: Macd | null;
  atrPct: number | null;
  rangePosition: number | null;
  relativeVolume: number | null;
  sessions: number;
};

/** Every technical input from completed daily candles, oldest first. Null when there are no candles. */
export function technicalsFrom(candles: CandleRow[]): Technicals | null {
  if (candles.length === 0) return null;
  const closes = candles.map((c) => c.close);
  const last = candles[candles.length - 1];
  const atrValue = atr(candles, 14);
  return {
    asOf: last.date,
    close: last.close,
    previousClose: candles.length > 1 ? candles[candles.length - 2].close : null,
    sma20: sma(closes, 20),
    sma50: sma(closes, 50),
    sma200: sma(closes, 200),
    rsi14: rsi(closes, 14),
    macd: macd(closes),
    atrPct: atrValue === null ? null : (atrValue / last.close) * 100,
    rangePosition: rangePosition(candles),
    relativeVolume: relativeVolume(candles),
    sessions: candles.length,
  };
}
