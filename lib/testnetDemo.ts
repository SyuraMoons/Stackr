import type { Config } from "./config";

/**
 * Base Sepolia only. Testnet copies the mainnet pool price, and real gaps are usually inside the cost, so a
 * testnet agent would never trade. This moves the pool price testnet agents see (and the mock router fills at)
 * on a slow wave around the real one, so buys and sells can be shown. Every decision row says so.
 * Mainnet never shifts: `loadConfig` sets the swing to 0 there, and `demoShiftBps` checks the network again.
 */

/** One full wave: down, back, up, back. */
export const DEMO_PERIOD_MS = 60 * 60 * 1000;
/** Default swing on Base Sepolia, in bps either side of the real pool price. */
export const DEFAULT_DEMO_SWING_BPS = 200;
/** The swing can never be set past this. */
export const MAX_DEMO_SWING_BPS = 500;

/** The swing from the env: default on Base Sepolia, 0 (off) when set to 0, and always 0 on mainnet. */
export function demoSwingFrom(network: Config["network"], value: string | undefined): number {
  if (network !== "base-sepolia") return 0;
  if (value === undefined || value.trim() === "") return DEFAULT_DEMO_SWING_BPS;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return Math.min(Math.round(parsed), MAX_DEMO_SWING_BPS);
}

/** The shift, in whole bps, at this moment. Negative makes the pool cheaper. 0 on mainnet or when off. */
export function demoShiftBps(config: Pick<Config, "network" | "testnetDemoSwingBps">, nowMs: number): number {
  if (config.network !== "base-sepolia" || !(config.testnetDemoSwingBps > 0)) return 0;
  const phase = ((nowMs % DEMO_PERIOD_MS) / DEMO_PERIOD_MS) * 2 * Math.PI;
  return Math.round(config.testnetDemoSwingBps * Math.sin(phase));
}

/** The pool price with the shift applied. */
export function shiftedPrice(price: number, shiftBps: number): number {
  return shiftBps === 0 ? price : price * (1 + shiftBps / 10_000);
}

/** The label put in front of every decision reason while the shift is on. */
export function demoLabel(shiftBps: number): string {
  const sign = shiftBps > 0 ? "+" : "";
  return `testnet demo: pool price moved ${sign}${shiftBps} bps from mainnet. `;
}
