import { eventClassesSince, insertEventClass, takeLlmCall, type EventClassRow } from "../db";
import { loadFilingText, loadRecentFilings, recentEvents, type EdgarDeps } from "./edgar";
import { classifyEvent, type LlmConfig } from "./llm";
import { EVENT_WINDOW_DAYS } from "./score";

/** 8-Ks this far back are classified, so an adverse event is not missed just because the agent was off for a week. */
const CLASSIFY_DAYS = 30;
/** Stored classifications this far back are checked for an unresolved adverse event. */
const OPEN_DAYS = 180;
/** A cap on model calls per run, newest first. */
const MAX_PER_RUN = 8;

export type Sentiment = {
  /** Filed within the last 7 days, for SS. */
  events: EventClassRow[];
  /** Every stored classification in the lookback, for the adverse check. */
  openEvents: EventClassRow[];
  /** False when the filings list could not be read or a classification failed. Sentiment is then unknown. */
  searchOk: boolean;
  error: string | null;
};

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * Reads the company's recent 8-Ks, classifies the new ones, and returns what is stored. A filing is
 * classified once. If anything fails, `searchOk` is false and the report treats sentiment as unknown.
 */
export async function loadSentiment(
  symbol: string,
  cik: string,
  deps: {
    edgar: EdgarDeps;
    llm: LlmConfig;
    databasePath: string;
    nowMs: number;
    /** Model calls allowed per UTC day across every wallet. A filing is shared by all of them, so it counts here only. */
    dailyLimit?: number;
  },
): Promise<Sentiment> {
  const { nowMs, databasePath } = deps;
  const read = (): Sentiment["events"] => eventClassesSince(databasePath, symbol, day(nowMs - EVENT_WINDOW_DAYS * 86_400_000));
  const readOpen = (): EventClassRow[] => eventClassesSince(databasePath, symbol, day(nowMs - OPEN_DAYS * 86_400_000));
  try {
    const filings = await loadRecentFilings(cik, deps.edgar);
    const candidates = recentEvents(filings, nowMs, CLASSIFY_DAYS);
    const known = new Set(readOpen().map((event) => event.accession));
    const fresh = candidates.filter((filing) => !known.has(filing.accession)).slice(0, MAX_PER_RUN);

    // Oldest first, so a later filing can resolve an earlier open event.
    for (const filing of fresh.reverse()) {
      const openKeys = readOpen().filter((event) => event.adverse).map((event) => event.eventKey);
      if (deps.llm.apiKey && deps.dailyLimit !== undefined && !takeLlmCall(databasePath, [{ scope: "all", limit: deps.dailyLimit }], nowMs)) {
        throw new Error("The daily model call limit is reached. New filings wait until tomorrow (UTC).");
      }
      const text = await loadFilingText(cik, filing, deps.edgar);
      const result = await classifyEvent(
        { symbol, form: filing.form, items: filing.items, filedAt: filing.filedAt, text, openKeys },
        deps.llm,
      );
      insertEventClass(databasePath, {
        accession: filing.accession,
        symbol,
        filedAt: filing.filedAt,
        eventKey: result.eventKey,
        score: result.score,
        specificity: result.specificity,
        adverse: result.adverse,
        resolves: result.resolves,
        summary: result.summary,
        model: result.model,
      });
    }
    return { events: read(), openEvents: readOpen(), searchOk: true, error: null };
  } catch (error) {
    return { events: read(), openEvents: readOpen(), searchOk: false, error: error instanceof Error ? error.message : "unknown" };
  }
}
