import type { DecisionRow } from "./types";

const PRICE = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 8,
  minimumFractionDigits: 0,
});

export function listNames(symbols: string[]): string {
  if (symbols.length === 0) return "no names";
  if (symbols.length === 1) return symbols[0];
  if (symbols.length === 2) return `${symbols[0]} and ${symbols[1]}`;
  return `${symbols.slice(0, -1).join(", ")}, and ${symbols[symbols.length - 1]}`;
}

export function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  const hour = String(date.getUTCHours()).padStart(2, "0");
  const minute = String(date.getUTCMinutes()).padStart(2, "0");
  return `${year}-${month}-${day} ${hour}:${minute} UTC`;
}

/** The digits the log stored. Trailing zeros are not added. */
export function formatPrice(value: number | null): string | null {
  if (value === null || !Number.isFinite(value)) return null;
  return PRICE.format(value);
}

/** A signed gap in basis points. Negative uses a minus sign, not a hyphen. */
export function formatGap(bps: number | null): string | null {
  if (bps === null || !Number.isFinite(bps)) return null;
  const body = PRICE.format(Math.abs(bps));
  if (bps < 0) return `\u2212${body} bps`;
  if (bps > 0) return `+${body} bps`;
  return "0 bps";
}

export function decisionWord(kind: DecisionRow["kind"] | string): string {
  if (kind === "buy") return "Buy";
  if (kind === "sell") return "Sell";
  if (kind === "refuse") return "Refuse";
  if (kind === "wait") return "Wait";
  if (kind.length === 0) return "Refuse";
  return kind.slice(0, 1).toUpperCase() + kind.slice(1);
}

export function decisionTone(kind: string): "buy" | "sell" | "text" {
  if (kind === "buy") return "buy";
  if (kind === "sell") return "sell";
  return "text";
}

export function publishedIsStale(published: number | null, reason: string): boolean {
  return published !== null && reason.toLowerCase().includes("stale published value");
}

function shortenMiddle(value: string): string {
  if (value.length <= 12) return value;
  return `${value.slice(0, 6)}…${value.slice(-4)}`;
}

export function truncateHash(hash: string): string {
  return shortenMiddle(hash);
}

export function truncateAddress(address: string): string {
  return shortenMiddle(address);
}

/** A token amount already scaled to whole units. Trailing zeros are dropped. */
export function formatAmount(value: string): string | null {
  if (!/^\d+(\.\d+)?$/.test(value)) return null;
  const [whole, frac = ""] = value.split(".");
  const trimmed = frac.replace(/0+$/, "");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return trimmed.length > 0 ? `${grouped}.${trimmed}` : grouped;
}

/** Where a transaction is shown, per network the agent wallets can live on. */
export const EXPLORER_TX: Record<string, string> = {
  base: "https://basescan.org/tx/",
  "base-sepolia": "https://sepolia.basescan.org/tx/",
};

export function txUrl(hash: string, network = "base"): string | null {
  if (!/^0x[0-9a-fA-F]{64}$/.test(hash)) return null;
  return `${EXPLORER_TX[network] ?? EXPLORER_TX.base}${hash}`;
}

/** A 0 to 100 score to one decimal. Unknown is a word, never a zero. */
export function formatScore(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "Unknown";
  return value.toFixed(1);
}

/** A fraction as a percent with one decimal, 0.812 -> "81.2%". Null when unknown. */
export function formatPercent(fraction: number | null): string | null {
  if (fraction === null || !Number.isFinite(fraction)) return null;
  const body = Math.abs(fraction * 100).toFixed(1);
  return fraction < 0 ? `\u2212${body}%` : `${body}%`;
}

/** Dollars with two decimals. A negative uses the minus sign. Null when unknown. */
export function formatUsd(value: number | null): string | null {
  if (value === null || !Number.isFinite(value)) return null;
  const body = Math.abs(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return value < 0 ? `\u2212$${body}` : `$${body}`;
}

/** How far a gap is toward the threshold, 0 to 1. Direction does not matter. Null when there is no gap. */
export function gapProgress(gapBps: number | null, minGapBps: number): number | null {
  if (gapBps === null || !Number.isFinite(gapBps) || minGapBps <= 0) return null;
  return Math.min(Math.abs(gapBps) / minGapBps, 1);
}

/** The word for a row's gap against the threshold. */
export function gapStatus(
  row: { published: number | null; pool: number | null; gapBps: number | null; reason: string } | null,
  minGapBps: number,
): string {
  if (!row) return "No reading";
  if (publishedIsStale(row.published, row.reason)) return "Stale";
  if (row.pool === null) return "No pool price";
  if (row.gapBps === null) return "No gap";
  return Math.abs(row.gapBps) >= minGapBps ? "Above threshold" : "Below threshold";
}

const PRICE_SHORT = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 4,
  minimumFractionDigits: 2,
});

/** Display price, 2 to 4 decimals. The full stored value belongs in a title attribute. */
export function formatPriceShort(value: number | null): string | null {
  if (value === null || !Number.isFinite(value)) return null;
  return PRICE_SHORT.format(value);
}

/** mm:ss until the next tick, or null if it is already due or the time is unknown. */
export function countdown(lastIso: string | null, tickMs: number, nowMs: number): string | null {
  if (!lastIso) return null;
  const last = new Date(lastIso).getTime();
  if (Number.isNaN(last)) return null;
  const left = last + tickMs - nowMs;
  if (left <= 0) return null;
  const total = Math.ceil(left / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

const SUPPLY = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const SUPPLY_WHOLE = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

/** A token count: whole numbers with separators below 100,000, compact above (1.2M). Null for none. */
export function formatSupply(value: number | null): string | null {
  if (value === null || !Number.isFinite(value) || value <= 0) return null;
  return value >= 100_000 ? SUPPLY.format(value) : SUPPLY_WHOLE.format(value);
}

/** YYYY-MM-DD in UTC, or null when the date is missing or unreadable. */
export function formatDay(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}
