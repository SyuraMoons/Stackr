import { candlesFor, deleteCandles, upsertCandles, type CandleRow } from "../db";

const TIINGO = "https://api.tiingo.com/tiingo/daily";
/** SMA200 needs 200 sessions, and the P/E history wants a few years. */
const HISTORY_YEARS = 5;
const OVERLAP_DAYS = 7;

type TiingoBar = {
  date: string;
  adjOpen?: number;
  adjHigh?: number;
  adjLow?: number;
  adjClose?: number;
  adjVolume?: number;
};

/** Split-adjusted bars. The date is the session's date, from the first 10 characters of the timestamp. */
export function parseTiingo(body: unknown): CandleRow[] {
  if (!Array.isArray(body)) throw new Error("Tiingo did not return a list of prices.");
  const out: CandleRow[] = [];
  for (const raw of body as TiingoBar[]) {
    const { adjOpen, adjHigh, adjLow, adjClose, adjVolume } = raw;
    if (typeof raw.date !== "string" || ![adjOpen, adjHigh, adjLow, adjClose, adjVolume].every((n) => typeof n === "number" && Number.isFinite(n))) continue;
    out.push({
      date: raw.date.slice(0, 10),
      open: adjOpen as number,
      high: adjHigh as number,
      low: adjLow as number,
      close: adjClose as number,
      volume: adjVolume as number,
    });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** The date and hour in New York, where the US session closes. */
export function newYorkNow(now: Date): { date: string; hour: number; minute: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "00";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")), minute: Number(get("minute")) };
}

/**
 * Drops any bar that is not a finished session. A bar dated today in New York counts only after
 * 16:30 there, which leaves time for the close print. Later dates are never finished.
 */
export function completedSessions(candles: CandleRow[], now = new Date()): CandleRow[] {
  const ny = newYorkNow(now);
  const afterClose = ny.hour > 16 || (ny.hour === 16 && ny.minute >= 30);
  return candles.filter((candle) => candle.date < ny.date || (candle.date === ny.date && afterClose));
}

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export type CandleDeps = {
  databasePath: string;
  apiKey: string | null;
  fetch?: typeof fetch;
  now?: () => Date;
};

/**
 * Completed daily candles for one ticker, oldest first. Stored bars are reused, and only the days
 * since the last stored bar are fetched. Throws when there is no key and nothing stored.
 */
export async function loadCandles(symbol: string, ticker: string, deps: CandleDeps): Promise<CandleRow[]> {
  const now = (deps.now ?? (() => new Date()))();
  const stored = candlesFor(deps.databasePath, symbol);
  const lastStored = stored.length > 0 ? stored[stored.length - 1].date : null;
  const yesterday = isoDay(new Date(now.getTime() - 24 * 60 * 60 * 1000));

  if (deps.apiKey && (lastStored === null || lastStored < yesterday)) {
    const doFetch = deps.fetch ?? fetch;
    const get = async (from: string) => {
      const url = `${TIINGO}/${encodeURIComponent(ticker)}/prices?startDate=${from}&resampleFreq=daily`;
      const response = await doFetch(url, { headers: { Authorization: `Token ${deps.apiKey}`, "Content-Type": "application/json" } });
      if (!response.ok) throw new Error(`Tiingo returned ${response.status} for ${ticker}.`);
      return parseTiingo(await response.json());
    };
    const fullFrom = isoDay(new Date(now.getTime() - HISTORY_YEARS * 365 * 24 * 60 * 60 * 1000));

    if (lastStored === null) {
      upsertCandles(deps.databasePath, symbol, await get(fullFrom));
    } else {
      // Start a week back. A split or dividend makes Tiingo restate its adjusted history, so if the
      // overlap no longer matches what is stored, the stored history is replaced rather than patched.
      const overlapFrom = isoDay(new Date(Date.parse(lastStored) - OVERLAP_DAYS * 24 * 60 * 60 * 1000));
      const fresh = await get(overlapFrom);
      const byDate = new Map(stored.map((candle) => [candle.date, candle]));
      const restated = fresh.some((candle) => {
        const old = byDate.get(candle.date);
        return old !== undefined && Math.abs(old.close - candle.close) > Math.abs(old.close) * 0.001;
      });
      if (restated) {
        const full = await get(fullFrom);
        deleteCandles(deps.databasePath, symbol);
        upsertCandles(deps.databasePath, symbol, full);
      } else if (fresh.length > 0) {
        upsertCandles(deps.databasePath, symbol, fresh);
      }
    }
  } else if (!deps.apiKey && stored.length === 0) {
    throw new Error("TIINGO_API_KEY is not set and there are no stored candles.");
  }

  return completedSessions(candlesFor(deps.databasePath, symbol), now);
}
