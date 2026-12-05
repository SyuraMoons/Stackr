import type { EventClassRow } from "../db";
import type { CompanyFacts, Fact, Fundamentals } from "./facts.ts";
import type { Technicals } from "./indicators.ts";
import { buildReport, type ResearchReportData } from "./score.ts";

/** Test fixtures only. The numbers are synthetic and follow simple formulas, so an expectation can be worked out by hand. */

const FY_START = { 24: "2023-01-30", 25: "2024-01-29", 26: "2025-01-27" } as const;

/** Ten fiscal quarters. `i` runs 0..9, `k` is the quarter within its fiscal year. */
export const QUARTERS = [
  { start: "2023-01-30", end: "2023-04-30", fy: 24, k: 1 },
  { start: "2023-05-01", end: "2023-07-30", fy: 24, k: 2 },
  { start: "2023-07-31", end: "2023-10-29", fy: 24, k: 3 },
  { start: "2023-10-30", end: "2024-01-28", fy: 24, k: 4 },
  { start: "2024-01-29", end: "2024-04-28", fy: 25, k: 1 },
  { start: "2024-04-29", end: "2024-07-28", fy: 25, k: 2 },
  { start: "2024-07-29", end: "2024-10-27", fy: 25, k: 3 },
  { start: "2024-10-28", end: "2025-01-26", fy: 25, k: 4 },
  { start: "2025-01-27", end: "2025-04-27", fy: 26, k: 1 },
  { start: "2025-04-28", end: "2025-07-27", fy: 26, k: 2 },
] as const;

export const revenue = (i: number) => 100 + 10 * i;
export const eps = (i: number) => 0.5 + 0.1 * i;
export const operatingIncome = (i: number) => 0.5 * revenue(i);
export const ocf = (i: number) => 0.3 * revenue(i);
export const capex = (i: number) => 0.05 * revenue(i);

function addDays(date: string, days: number): string {
  return new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);
}

const accn = (i: number) => `0001045810-25-${String(i).padStart(6, "0")}`;

/** Income items: a standalone three months for quarters 1 to 3, year to date, and the full year. No standalone fourth quarter, as filed. */
function incomeFacts(value: (i: number) => number): Fact[] {
  const out: Fact[] = [];
  QUARTERS.forEach((q, i) => {
    const filed = addDays(q.end, 30);
    if (q.k <= 3) out.push({ start: q.start, end: q.end, val: value(i), accn: accn(i), filed });
    const group = QUARTERS.map((entry, index) => ({ entry, index })).filter(({ entry }) => entry.fy === q.fy && entry.k <= q.k);
    if (q.k >= 2) out.push({ start: FY_START[q.fy], end: q.end, val: group.reduce((s, { index }) => s + value(index), 0), accn: accn(i), filed });
  });
  return out;
}

/** Cash-flow items: year to date only. */
function cashFlowFacts(value: (i: number) => number): Fact[] {
  return QUARTERS.map((q, i) => {
    const sum = QUARTERS.reduce((s, entry, index) => (entry.fy === q.fy && entry.k <= q.k ? s + value(index) : s), 0);
    return { start: FY_START[q.fy], end: q.end, val: sum, accn: accn(i), filed: addDays(q.end, 30) };
  });
}

const instant = (value: number, end = "2025-07-27"): Fact[] => [{ end, val: value, accn: accn(9), filed: addDays(end, 30) }];

export function companyFacts(): CompanyFacts {
  return {
    facts: {
      "us-gaap": {
        Revenues: { units: { USD: incomeFacts(revenue) } },
        OperatingIncomeLoss: { units: { USD: incomeFacts(operatingIncome) } },
        EarningsPerShareDiluted: { units: { "USD/shares": incomeFacts(eps) } },
        NetCashProvidedByUsedInOperatingActivities: { units: { USD: cashFlowFacts(ocf) } },
        PaymentsToAcquirePropertyPlantAndEquipment: { units: { USD: cashFlowFacts(capex) } },
        StockholdersEquity: { units: { USD: instant(1000) } },
        LongTermDebt: { units: { USD: instant(500) } },
        AssetsCurrent: { units: { USD: instant(300) } },
        LiabilitiesCurrent: { units: { USD: instant(150) } },
      },
    },
  };
}

/** Strong, fresh fundamentals. `filedAt` is recent against `NOW`. */
export function fundamentalsFixture(over: Partial<Fundamentals> = {}): Fundamentals {
  return {
    periodEnd: "2026-03-29",
    filedAt: "2026-04-25",
    revenueGrowth: 0.4,
    epsGrowth: 0.5,
    operatingMargin: 0.5,
    operatingMarginChange: 0.03,
    ocfQuarter: 5_000_000_000,
    ocfMargin: 0.4,
    fcfMarginTtm: 0.3,
    debtToEquity: 0.3,
    relativePe: 0.8,
    currentRatio: 3,
    accessions: ["0001045810-26-000010"],
    ...over,
  };
}

export const NOW = Date.parse("2026-05-20T15:00:00Z");

export function technicalsFixture(over: Partial<Technicals> = {}): Technicals {
  return {
    asOf: "2026-05-19",
    close: 110,
    previousClose: 108,
    sma20: 105,
    sma50: 100,
    sma200: 90,
    rsi14: 60,
    macd: { macd: 2, signal: 1, histogram: 1 },
    atrPct: 2,
    rangePosition: 0.9,
    relativeVolume: 1.5,
    sessions: 400,
    ...over,
  };
}

export function eventFixture(over: Partial<EventClassRow> = {}): EventClassRow {
  return {
    accession: "0001045810-26-000020",
    symbol: "NVDAc",
    filedAt: "2026-05-18",
    eventKey: "q1-earnings",
    score: 1,
    specificity: 1,
    adverse: false,
    resolves: [],
    summary: "Quarterly results above guidance.",
    model: "test-model",
    ...over,
  };
}

export type ReportOverrides = {
  fundamentals?: Partial<Fundamentals>;
  technicals?: Partial<Technicals> | null;
  events?: EventClassRow[];
  openEvents?: EventClassRow[];
  sentimentSearchOk?: boolean;
};

export function reportFixture(over: ReportOverrides = {}): ResearchReportData {
  const events = over.events ?? [];
  return buildReport({
    symbol: "NVDAc",
    ticker: "NVDA",
    fundamentals: fundamentalsFixture(over.fundamentals),
    technicals: over.technicals === null ? null : technicalsFixture(over.technicals),
    events,
    openEvents: over.openEvents ?? events,
    sentimentSearchOk: over.sentimentSearchOk ?? true,
    nowMs: NOW,
  });
}
