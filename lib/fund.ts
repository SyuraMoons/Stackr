/** Most ETH the Fund form sends for gas in one go, so a typo like "1" cannot send a whole ETH. */
export const MAX_GAS_ETH_WEI = 10_000_000_000_000_000n; // 0.01 ETH
/** Gas suggested when the agent wallet is low: enough for many swaps on Base. */
export const SUGGESTED_GAS_ETH = "0.0005";

export type ParsedAmount = { ok: true; units: bigint } | { ok: false; error: string };

/**
 * Parses a typed amount into base units without floating point. Empty means "send none" only when
 * `optional` is set. Rejects zero, negatives, extra decimals, and anything above `max`.
 */
export function parseAmount(
  input: string,
  decimals: number,
  { label, max, maxText, optional = false }: { label: string; max?: bigint; maxText?: string; optional?: boolean },
): ParsedAmount {
  const text = input.trim();
  if (text === "") return optional ? { ok: true, units: 0n } : { ok: false, error: `Enter how much ${label} to send.` };
  if (!/^\d+(\.\d+)?$/.test(text)) return { ok: false, error: `${label} amount must be a plain number, like 10 or 2.5.` };
  const [whole, frac = ""] = text.split(".");
  if (frac.length > decimals) return { ok: false, error: `${label} has at most ${decimals} decimals.` };
  const units = BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, "0") || "0");
  if (units === 0n) return optional ? { ok: true, units: 0n } : { ok: false, error: `${label} amount must be more than 0.` };
  if (max !== undefined && units > max) {
    return { ok: false, error: maxText ?? `That is more ${label} than allowed.` };
  }
  return { ok: true, units };
}
