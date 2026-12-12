import type { NetworkId } from "./config";

/**
 * The published value (Coinbase `nav_price`) follows the stock only while the US market is open. At night,
 * on weekends and on holidays it sits still while the pool keeps trading, so a gap then usually means news
 * moved the stock, not that the pool is mispriced. The agents read the published value as current only
 * during the NYSE regular session.
 */

/** A published value older than this is stale even during the session. The feed updates at least every 24 hours. */
export const STALE_MS = 24 * 60 * 60 * 1000;
/** Minutes after the 09:30 open before the published value counts, so the feed can catch up with the opening move. */
export const OPEN_BUFFER_MIN = 15;

const OPEN_MIN = 9 * 60 + 30;
const CLOSE_MIN = 16 * 60;
const EARLY_CLOSE_MIN = 13 * 60;

/** NYSE full-day closures, New York dates. Add the next year before it starts; a year missing here keeps trading off. */
const HOLIDAYS: Record<number, string[]> = {
  2026: [
    "2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25",
    "2026-06-19", "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25",
  ],
  2027: [
    "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31",
    "2027-06-18", "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24",
  ],
};

/** NYSE 13:00 closes, New York dates. */
const EARLY_CLOSES: Record<number, string[]> = {
  2026: ["2026-11-27", "2026-12-24"],
  2027: ["2027-11-26"],
};

export type Session = { open: boolean; reason: string | null };

const newYork = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function newYorkParts(nowMs: number) {
  const parts = Object.fromEntries(newYork.formatToParts(new Date(nowMs)).map((part) => [part.type, part.value]));
  return {
    year: Number(parts.year),
    date: `${parts.year}-${parts.month}-${parts.day}`,
    weekday: parts.weekday,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** Whether the NYSE regular session is open at `nowMs`, past the opening buffer. Daylight saving follows America/New_York. */
export function usSession(nowMs: number): Session {
  const { year, date, weekday, minutes } = newYorkParts(nowMs);
  const closed = (why: string): Session => ({ open: false, reason: `outside US market hours: ${why}` });

  if (!HOLIDAYS[year]) {
    return { open: false, reason: `no NYSE calendar for ${year} in lib/marketHours.ts, so trading stays off` };
  }
  if (weekday === "Sat" || weekday === "Sun") return closed("weekend");
  if (HOLIDAYS[year].includes(date)) return closed(`NYSE holiday (${date})`);

  const start = OPEN_MIN + OPEN_BUFFER_MIN;
  const end = EARLY_CLOSES[year]?.includes(date) ? EARLY_CLOSE_MIN : CLOSE_MIN;
  if (minutes < start) {
    return closed(`before ${clock(start)} New York time (the 09:30 open plus ${OPEN_BUFFER_MIN} minutes for the feed to catch up)`);
  }
  if (minutes >= end) return closed(`after the ${clock(end)} New York close`);
  return { open: true, reason: null };
}

export type Freshness = { fresh: boolean; staleReason: string | null };

/**
 * Whether the published value can be traded against. On mainnet it must be under 24 hours old and the
 * session open. Base Sepolia skips both checks so the test network trades at any hour with test funds.
 */
export function feedFreshness(input: {
  network: NetworkId;
  published: number | null;
  updatedAt: string | null;
  nowMs: number;
}): Freshness {
  const { network, published, updatedAt, nowMs } = input;
  if (published === null) return { fresh: false, staleReason: null };
  if (network === "base-sepolia") return { fresh: true, staleReason: null };

  const updatedMs = updatedAt === null ? Number.NaN : Date.parse(updatedAt);
  if (!Number.isFinite(updatedMs) || nowMs - updatedMs > STALE_MS) {
    return { fresh: false, staleReason: `stale published value (last update ${updatedAt ?? "unknown"})` };
  }
  const session = usSession(nowMs);
  if (!session.open) return { fresh: false, staleReason: session.reason };
  return { fresh: true, staleReason: null };
}
