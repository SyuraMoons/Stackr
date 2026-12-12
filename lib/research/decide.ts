import { MIN_TRADE_USDC, sellAmount, type Holdings } from "../rule";
import type { ResearchReportData } from "./score";

/** A new buy is refused when the pool is more than this far above the published value. */
export const MAX_PREMIUM_BPS = 200;
/** A sell is held back when the pool is more than this far below the published value. */
export const MAX_DISCOUNT_BPS = 200;

export type ResearchAction = "buy" | "sell" | "wait";

export type ResearchDecision = {
  /** What the scores asked for, before the execution checks. Stays on the row beside a wait. */
  proposed: ResearchAction;
  final: ResearchAction;
  reason: string;
  /** USDC base units for a buy, token base units for a sell. Null for a wait. */
  amountIn: bigint | null;
};

export type ExecutionContext = {
  published: number | null;
  pool: number | null;
  feedFresh: boolean;
  /** Why the feed is not fresh, e.g. outside US market hours. Defaults to "stale published value". */
  staleReason?: string | null;
  pausedFeatures: string[];
  holdings: Holdings;
};

/** Whether the wallet holds a real position, not dust. */
export function hasPosition(holdings: Holdings, pool: number | null): boolean {
  if (holdings.tokenRaw <= 0n) return false;
  if (pool === null) return true;
  const priceMicro = BigInt(Math.round(pool * 1_000_000));
  const unit = 10n ** BigInt(holdings.tokenDecimals);
  return (holdings.tokenRaw * priceMicro) / unit >= MIN_TRADE_USDC;
}

/**
 * Buy, sell, or wait, from the report and the execution context. Deterministic: nothing a model
 * wrote reaches this function except the numeric event scores already folded into SS, and a failed
 * gate cannot be overridden from here.
 */
export function decideResearch(report: ResearchReportData, context: ExecutionContext): ResearchDecision {
  const { holdings, pool, published } = context;
  const open = hasPosition(holdings, pool);
  const failed = report.gates.filter((gate) => !gate.passed);

  const wait = (proposed: ResearchAction, reason: string): ResearchDecision => ({ proposed, final: "wait", reason, amountIn: null });

  if (open) {
    const broke = report.adverse.length > 0;
    if (report.exitSignal !== true && !broke) {
      return wait("wait", "Holding. The close is above SMA20 and no adverse event is open, so there is no exit.");
    }
    const why = report.exitSignal === true ? "the completed close is back under SMA20" : "an unresolved adverse event broke the thesis";
    const blocked = executionBlock(context, "sell");
    if (blocked) return wait("sell", `Exit signal: ${why}. Waiting: ${blocked}. The position stays open.`);
    const amountIn = sellAmount(holdings, pool as number);
    if (amountIn === null) return wait("sell", `Exit signal: ${why}. Waiting: the position is too small to sell.`);
    return { proposed: "sell", final: "sell", reason: `Exit: ${why}`, amountIn };
  }

  if (failed.length > 0) {
    return wait("wait", `No new buy. Failed: ${failed.map((gate) => `${gate.label} (${gate.detail})`).join("; ")}.`);
  }

  const blocked = executionBlock(context, "buy");
  if (blocked) return wait("buy", `Proposed a buy, waiting: ${blocked}.`);

  const amountIn = holdings.usdcRaw < holdings.capUsdc ? holdings.usdcRaw : holdings.capUsdc;
  if (amountIn < MIN_TRADE_USDC) return wait("buy", "Proposed a buy, waiting: the wallet holds too little USDC.");
  return { proposed: "buy", final: "buy", reason: `Buy: IDS ${report.ids.toFixed(1)}, every gate passed`, amountIn };
}

/** The execution check from RESEARCH_AGENT.md. Returns why the swap cannot go now, or null. */
function executionBlock(context: ExecutionContext, side: "buy" | "sell"): string | null {
  const { published, pool, feedFresh, staleReason, pausedFeatures } = context;
  if (pausedFeatures.length > 0) return `Coinbase paused ${pausedFeatures.join(", ")} for this token`;
  if (published === null) return "stale published value";
  if (!feedFresh) return staleReason ?? "stale published value";
  if (pool === null || !(pool > 0)) return "no pool price";
  const gapBps = ((pool - published) / published) * 10_000;
  if (side === "buy" && gapBps > MAX_PREMIUM_BPS) return `excessive premium (${Math.round(gapBps)} bps over the published value)`;
  if (side === "sell" && gapBps < -MAX_DISCOUNT_BPS) return `excessive discount (${Math.round(-gapBps)} bps under the published value)`;
  return null;
}
