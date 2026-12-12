import type { Config } from "../config";
import { loadCandles } from "./candles";
import { companyFor } from "./companies";
import { loadCompanyFacts, type EdgarDeps } from "./edgar";
import { loadSentiment } from "./events";
import { extractFundamentals } from "./facts";
import { technicalsFrom } from "./indicators";
import { BANKR_ENDPOINT, type LlmConfig } from "./llm";
import { buildReport, type ResearchReportData } from "./score";

export type ReportDeps = { fetch?: typeof fetch; now?: () => number };

export function edgarDeps(config: Config, deps: ReportDeps = {}): EdgarDeps {
  return { databasePath: config.databasePath, userAgent: config.secUserAgent, fetch: deps.fetch, now: deps.now };
}

export function llmConfig(config: Config, deps: ReportDeps = {}): LlmConfig {
  // Bankr's LLM Gateway serves the model calls when its key is set. It never touches a swap or a wallet.
  const openrouter: LlmConfig = { apiKey: config.openrouterApiKey, model: config.openrouterModel, provider: "openrouter", fetch: deps.fetch };
  if (config.bankrApiKey) {
    // OpenRouter answers if Bankr fails, e.g. 402 with no credits, so a gateway outage never blocks research.
    return {
      apiKey: config.bankrApiKey,
      model: config.bankrModel,
      provider: "bankr",
      baseUrl: BANKR_ENDPOINT,
      fetch: deps.fetch,
      ...(openrouter.apiKey ? { fallback: openrouter } : {}),
    };
  }
  return openrouter;
}

/** The close on or before a date, from sorted candles. */
function closeLookup(candles: { date: string; close: number }[]): (date: string) => number | null {
  return (date) => {
    let found: number | null = null;
    for (const candle of candles) {
      if (candle.date > date) break;
      found = candle.close;
    }
    return found;
  };
}

/**
 * Gathers everything for one name and scores it: company facts from SEC, completed daily candles,
 * and the classified 8-Ks. Throws when the company facts or the candles cannot be had, because a
 * score built on nothing is not a score. A failed sentiment search does not throw: it makes SS
 * unknown, which blocks a new buy.
 */
export async function researchReport(symbol: string, config: Config, deps: ReportDeps = {}): Promise<ResearchReportData> {
  const company = companyFor(symbol);
  if (!company) throw new Error(`No company is registered for ${symbol}.`);
  const nowMs = deps.now?.() ?? Date.now();
  const edgar = edgarDeps(config, deps);

  const [candles, facts] = await Promise.all([
    loadCandles(symbol, company.ticker, { databasePath: config.databasePath, apiKey: config.tiingoApiKey, fetch: deps.fetch, now: () => new Date(nowMs) }),
    loadCompanyFacts(company.cik, edgar),
  ]);
  if (candles.length === 0) throw new Error(`No completed daily candles for ${company.ticker}.`);

  const fundamentals = extractFundamentals(facts, closeLookup(candles));
  const technicals = technicalsFrom(candles);
  const sentiment = await loadSentiment(symbol, company.cik, {
    edgar,
    llm: llmConfig(config, deps),
    databasePath: config.databasePath,
    nowMs,
    dailyLimit: config.llmDailyTotal,
  });

  const report = buildReport({
    symbol,
    ticker: company.ticker,
    fundamentals,
    technicals,
    events: sentiment.events,
    openEvents: sentiment.openEvents,
    sentimentSearchOk: sentiment.searchOk,
    nowMs,
  });
  if (sentiment.error) report.notes.push(`Sentiment unknown: ${sentiment.error}`);
  return report;
}

/** Remembers a report for a few minutes, so a tick with many wallets scores each name once. */
export function memoizedReports(config: Config, ttlMs = 5 * 60 * 1000, deps: ReportDeps = {}) {
  const memo = new Map<string, { at: number; report: Promise<ResearchReportData> }>();
  return (symbol: string): Promise<ResearchReportData> => {
    const now = Date.now();
    const hit = memo.get(symbol);
    if (hit && now - hit.at < ttlMs) return hit.report;
    const report = researchReport(symbol, config, deps);
    memo.set(symbol, { at: now, report });
    // A failure is not worth remembering.
    report.catch(() => memo.delete(symbol));
    return report;
  };
}
