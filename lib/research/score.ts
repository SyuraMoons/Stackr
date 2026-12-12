import type { EventClassRow } from "../db";
import type { GateResult } from "../types";
import type { Fundamentals } from "./facts";
import type { Technicals } from "./indicators";

/**
 * Pure scoring. No model, no network. RESEARCH_AGENT.md fixes the weights and the thresholds; the
 * bands below turn each raw figure into 0 to 100 and are the same ones written in that file.
 */

export type Band = readonly (readonly [x: number, y: number])[];

/** Linear between points, flat beyond the first and last. Points are sorted by x. */
export function interpolate(value: number, band: Band): number {
  if (value <= band[0][0]) return band[0][1];
  const last = band[band.length - 1];
  if (value >= last[0]) return last[1];
  for (let i = 1; i < band.length; i += 1) {
    const [x1, y1] = band[i];
    if (value <= x1) {
      const [x0, y0] = band[i - 1];
      return y0 + ((value - x0) / (x1 - x0)) * (y1 - y0);
    }
  }
  return last[1];
}

export const BANDS = {
  /** Fractions: 0.10 is 10%. */
  revenueGrowth: [[-0.1, 0], [0, 30], [0.1, 60], [0.25, 85], [0.5, 100]],
  epsGrowth: [[-0.2, 0], [0, 30], [0.15, 65], [0.3, 85], [0.6, 100]],
  operatingMarginLevel: [[0, 0], [0.1, 40], [0.2, 65], [0.35, 90], [0.5, 100]],
  /** Change in operating margin over a year, as a fraction. */
  operatingMarginChange: [[-0.05, 0], [0, 50], [0.05, 100]],
  ocfMargin: [[0, 0], [0.1, 40], [0.25, 75], [0.4, 100]],
  fcfMargin: [[-0.05, 0], [0, 20], [0.1, 55], [0.25, 85], [0.4, 100]],
  debtToEquity: [[0, 100], [0.5, 85], [1, 65], [2, 35], [4, 0]],
  /** Current P/E over the median of its own history: below 1 is cheap against itself. */
  relativePe: [[0.7, 100], [1, 65], [1.3, 35], [1.8, 0]],
  currentRatio: [[0.8, 0], [1, 30], [1.5, 65], [2, 85], [3, 100]],
  rsi: [[30, 20], [50, 60], [60, 100], [70, 90], [80, 50], [90, 30]],
  /** ATR as a percent of price. Too quiet and too wild both score low. */
  atrPct: [[0, 40], [0.5, 70], [1, 100], [3, 100], [5, 50], [8, 10]],
} as const satisfies Record<string, Band>;

export type Indicator = {
  key: string;
  label: string;
  /** Share of its own score (FCS or TCS), summing to 1 within the score. */
  weight: number;
  /** The raw figure, or null when unknown. */
  value: number | null;
  /** 0 to 100, or null when unknown. An unknown counts as 50 in the composite and lowers coverage. */
  score: number | null;
};

export const IDS_WEIGHTS = { fcs: 0.45, tcs: 0.4, ss: 0.15 } as const;
export const BUY_IDS = 65;
export const MIN_COVERAGE = 0.8;
export const STALE_FILING_DAYS = 150;
export const EVENT_WINDOW_DAYS = 7;

function band(value: number | null, points: Band): number | null {
  return value === null || !Number.isFinite(value) ? null : interpolate(value, points);
}

export function fundamentalIndicators(f: Fundamentals): Indicator[] {
  const level = band(f.operatingMargin, BANDS.operatingMarginLevel);
  const change = band(f.operatingMarginChange, BANDS.operatingMarginChange);
  // Level and year-over-year change. With no prior year, the level stands alone.
  const marginScore = level === null ? null : change === null ? level : 0.7 * level + 0.3 * change;
  return [
    { key: "revenue_growth", label: "Revenue growth, year over year", weight: 0.15, value: f.revenueGrowth, score: band(f.revenueGrowth, BANDS.revenueGrowth) },
    { key: "eps_growth", label: "Diluted EPS growth, year over year", weight: 0.1, value: f.epsGrowth, score: band(f.epsGrowth, BANDS.epsGrowth) },
    { key: "operating_margin", label: "Operating margin", weight: 0.2, value: f.operatingMargin, score: marginScore },
    { key: "ocf_margin", label: "Operating cash flow margin, latest quarter", weight: 0.125, value: f.ocfMargin, score: band(f.ocfMargin, BANDS.ocfMargin) },
    { key: "fcf_margin", label: "Free cash flow margin, trailing twelve months", weight: 0.125, value: f.fcfMarginTtm, score: band(f.fcfMarginTtm, BANDS.fcfMargin) },
    { key: "debt_to_equity", label: "Debt to equity", weight: 0.1, value: f.debtToEquity, score: band(f.debtToEquity, BANDS.debtToEquity) },
    { key: "relative_pe", label: "P/E against its own history", weight: 0.1, value: f.relativePe, score: band(f.relativePe, BANDS.relativePe) },
    { key: "current_ratio", label: "Current ratio", weight: 0.1, value: f.currentRatio, score: band(f.currentRatio, BANDS.currentRatio) },
  ];
}

export function technicalIndicators(t: Technicals | null): Indicator[] {
  const closes = t;
  const trendChecks: (boolean | null)[] = closes
    ? [
        closes.sma20 === null ? null : closes.close > closes.sma20,
        closes.sma50 === null ? null : closes.close > closes.sma50,
        closes.sma20 === null || closes.sma50 === null ? null : closes.sma20 > closes.sma50,
        closes.sma200 === null ? null : closes.close > closes.sma200,
        closes.sma50 === null || closes.sma200 === null ? null : closes.sma50 > closes.sma200,
      ]
    : [];
  const known = trendChecks.filter((check): check is boolean => check !== null);
  // Trend needs at least the SMA20 and SMA50 comparisons. SMA200 adds to it when it exists.
  const trend = known.length >= 3 ? (known.filter(Boolean).length / known.length) * 100 : null;

  const rsiScore = t ? band(t.rsi14, BANDS.rsi) : null;
  let macdScore: number | null = null;
  if (t?.macd) {
    const above = t.macd.macd > t.macd.signal;
    const positive = t.macd.macd > 0;
    macdScore = above && positive ? 100 : above ? 70 : positive ? 30 : 0;
  }
  const momentum = rsiScore !== null && macdScore !== null ? (rsiScore + macdScore) / 2 : null;

  let volume: number | null = null;
  if (t && t.relativeVolume !== null && t.previousClose !== null) {
    // Heavy volume on an up day is strength, on a down day it is weakness. Light volume says little.
    const heavy = Math.min(1, Math.max(0, (t.relativeVolume - 0.5) / 1));
    const change = t.close - t.previousClose;
    volume = change > 0 ? 50 + 50 * heavy : change < 0 ? 50 - 50 * heavy : 50;
  }

  return [
    { key: "trend", label: "Trend: close, SMA20, SMA50, SMA200", weight: 0.35, value: trend, score: trend },
    { key: "momentum", label: "Momentum: RSI(14) and MACD(12, 26, 9)", weight: 0.3, value: t?.rsi14 ?? null, score: momentum },
    { key: "volume", label: "Volume, signed by the day's price change", weight: 0.15, value: t?.relativeVolume ?? null, score: volume },
    { key: "volatility", label: "Volatility suitability, ATR(14) as a percent of price", weight: 0.1, value: t?.atrPct ?? null, score: t ? band(t.atrPct, BANDS.atrPct) : null },
    { key: "range", label: "Close within the prior 20-session range", weight: 0.1, value: t?.rangePosition ?? null, score: t?.rangePosition == null ? null : t.rangePosition * 100 },
  ];
}

/** Weighted mean of the known scores, an unknown counting as 50. `observed` is the share of weight that was known. */
export function composite(indicators: Indicator[]): { score: number; observed: number } {
  let total = 0;
  let observed = 0;
  for (const indicator of indicators) {
    total += indicator.weight * (indicator.score ?? 50);
    if (indicator.score !== null) observed += indicator.weight;
  }
  return { score: total, observed };
}

/** An adverse event stays open until a later filing names it in `resolves`. */
export function unresolvedAdverse(events: EventClassRow[]): EventClassRow[] {
  return events.filter(
    (event) =>
      event.adverse &&
      !events.some((later) => later.filedAt > event.filedAt && later.resolves.includes(event.eventKey)),
  );
}

/**
 * SS = 50 + 25 x the weighted mean of the classifications (-2 to +2). A weight is how specific the
 * event is, times how recent it is. One event written up twice counts once. Null means unknown.
 */
export function sentimentScore(events: EventClassRow[], searchSucceeded: boolean, nowMs: number): number | null {
  if (!searchSucceeded) return null;
  const latest = new Map<string, EventClassRow>();
  for (const event of events) {
    const seen = latest.get(event.eventKey);
    if (!seen || event.filedAt > seen.filedAt) latest.set(event.eventKey, event);
  }
  let weighted = 0;
  let weights = 0;
  for (const event of latest.values()) {
    const ageDays = Math.max(0, (nowMs - Date.parse(event.filedAt)) / (24 * 60 * 60 * 1000));
    const recency = Math.max(0.5, 1 - 0.5 * (ageDays / EVENT_WINDOW_DAYS));
    const weight = Math.min(1, Math.max(0.2, event.specificity)) * recency;
    weighted += weight * Math.max(-2, Math.min(2, event.score));
    weights += weight;
  }
  return weights === 0 ? 50 : 50 + 25 * (weighted / weights);
}

export type ResearchReportData = {
  symbol: string;
  ticker: string;
  asOf: string;
  fcs: number;
  tcs: number;
  /** Null when unknown. */
  ss: number | null;
  ids: number;
  coverage: number;
  fundamentals: Indicator[];
  technicals: Indicator[];
  gates: GateResult[];
  /** The completed close is under SMA20: the mandatory exit. Null when SMA20 is missing. */
  exitSignal: boolean | null;
  adverse: EventClassRow[];
  filingIds: string[];
  notes: string[];
  /** Raw inputs, kept so a row can be scored again. */
  inputs: { fundamentals: Fundamentals; technicals: Technicals | null; events: EventClassRow[] };
};

export type ReportInput = {
  symbol: string;
  ticker: string;
  fundamentals: Fundamentals;
  technicals: Technicals | null;
  /** Classified filings from the last 7 days, for SS. */
  events: EventClassRow[];
  /** Every stored classification in the lookback, for the unresolved-adverse check. */
  openEvents: EventClassRow[];
  /** False when the filings search or the classifier failed: sentiment is unknown. */
  sentimentSearchOk: boolean;
  nowMs: number;
};

export function buildReport(input: ReportInput): ResearchReportData {
  const { fundamentals, technicals, nowMs } = input;
  const fundamentalList = fundamentalIndicators(fundamentals);
  const technicalList = technicalIndicators(technicals);
  const fcs = composite(fundamentalList);
  const tcs = composite(technicalList);
  const ss = sentimentScore(input.events, input.sentimentSearchOk, nowMs);

  const ids = IDS_WEIGHTS.fcs * fcs.score + IDS_WEIGHTS.tcs * tcs.score + IDS_WEIGHTS.ss * (ss ?? 50);
  const coverage = IDS_WEIGHTS.fcs * fcs.observed + IDS_WEIGHTS.tcs * tcs.observed + (ss === null ? 0 : IDS_WEIGHTS.ss);

  const adverse = unresolvedAdverse(input.openEvents);
  const filedAgeDays = fundamentals.filedAt === null ? null : (nowMs - Date.parse(fundamentals.filedAt)) / (24 * 60 * 60 * 1000);

  const gates: GateResult[] = [
    gate("revenue_growth", "Revenue growth above 0", fundamentals.revenueGrowth !== null && fundamentals.revenueGrowth > 0,
      fundamentals.revenueGrowth === null ? "unknown: no comparable prior-year quarter" : `${(fundamentals.revenueGrowth * 100).toFixed(1)}% year over year`),
    gate("operating_cash_flow", "Quarterly operating cash flow above 0", fundamentals.ocfQuarter !== null && fundamentals.ocfQuarter > 0,
      fundamentals.ocfQuarter === null ? "unknown: no cash-flow quarter" : `${fundamentals.ocfQuarter.toLocaleString("en-US")} USD`),
    gate("close_above_sma20", "Close above SMA20", technicals !== null && technicals.sma20 !== null && technicals.close > technicals.sma20,
      technicals?.sma20 == null ? "unknown: SMA20 missing" : `close ${technicals.close.toFixed(2)}, SMA20 ${technicals.sma20.toFixed(2)}`),
    gate("sma20_above_sma50", "SMA20 above SMA50", technicals !== null && technicals.sma20 !== null && technicals.sma50 !== null && technicals.sma20 > technicals.sma50,
      technicals?.sma20 == null || technicals.sma50 == null ? "unknown: SMA20 or SMA50 missing" : `SMA20 ${technicals.sma20.toFixed(2)}, SMA50 ${technicals.sma50.toFixed(2)}`),
    gate("coverage", `Coverage at least ${MIN_COVERAGE * 100}%`, coverage >= MIN_COVERAGE - 1e-9, `${(coverage * 100).toFixed(1)}% of the weight observed`),
    gate("filings_fresh", `Latest filing within ${STALE_FILING_DAYS} days`, filedAgeDays !== null && filedAgeDays <= STALE_FILING_DAYS,
      filedAgeDays === null ? "unknown: no filing date" : `${Math.floor(filedAgeDays)} days old`),
    gate("sentiment_known", "Sentiment known", ss !== null, ss === null ? "unknown: the filings search or classifier failed" : `SS ${ss.toFixed(1)}`),
    gate("no_adverse_event", "No unresolved adverse event", adverse.length === 0,
      adverse.length === 0 ? "none open" : adverse.map((event) => event.summary).join("; ")),
    gate("ids", `IDS at least ${BUY_IDS}`, ids >= BUY_IDS, `IDS ${ids.toFixed(1)}`),
  ];

  const notes: string[] = [];
  if (technicals && technicals.sma200 === null) notes.push(`SMA200 missing: only ${technicals.sessions} sessions of history.`);

  return {
    symbol: input.symbol,
    ticker: input.ticker,
    asOf: technicals?.asOf ?? new Date(nowMs).toISOString().slice(0, 10),
    fcs: fcs.score,
    tcs: tcs.score,
    ss,
    ids,
    coverage,
    fundamentals: fundamentalList,
    technicals: technicalList,
    gates,
    exitSignal: technicals === null || technicals.sma20 === null ? null : technicals.close < technicals.sma20,
    adverse,
    filingIds: [...new Set([...fundamentals.accessions, ...input.events.map((event) => event.accession)])],
    notes,
    inputs: { fundamentals, technicals, events: input.events },
  };
}

function gate(id: string, label: string, passed: boolean, detail: string): GateResult {
  return { id, label, passed, detail };
}
