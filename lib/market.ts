import { getAddress, type Address } from "viem";
import type { Config } from "./config";
import { knownToken, readPoolQuote } from "./pool";
import { tradeThresholdBps } from "./poolMath";
import { feedFreshness } from "./marketHours";
import { fetchPublished } from "./quotes";
import { decide, type Decision, type Holdings } from "./rule";
import { demoLabel, demoShiftBps, shiftedPrice } from "./testnetDemo";
import type { DecisionRow } from "./types";

/** One symbol's prices at one moment. Read once per tick and shared by every wallet's decision. */
export type MarketSnapshot = {
  symbol: string;
  published: number | null;
  /** The published value can be traded against: recent and, on mainnet, inside the US session. See lib/marketHours.ts. */
  fresh: boolean;
  /** Why `fresh` is false, e.g. "outside US market hours: weekend". Null when fresh or when there is no published value. */
  staleReason?: string | null;
  contractAddress: string | null;
  multiplier: number | null;
  /** Features Coinbase has paused for this token. */
  pausedFeatures: string[];
  /** USDC per token from the pool. Null when the pool could not be read. */
  pool: number | null;
  /** The pool's address, which the router swaps through. Null when the pool could not be read. */
  poolAddress: Address | null;
  roundTripBps: number | null;
  /** Gap, in bps, a trade has to clear. */
  thresholdBps: number | null;
  /** Why a field is missing: a feed failure, or the pool miss. Prefixed onto the decision's reason. */
  reasonPrefix: string;
  poolMiss: string | null;
};

export type Evaluation = Decision & { reason: string };

export async function readMarket(config: Config, nowMs: number = Date.now()): Promise<MarketSnapshot[]> {
  const snapshots: MarketSnapshot[] = [];
  for (const symbol of config.watchlist) {
    snapshots.push(await readSymbol(config, symbol, nowMs));
  }
  return snapshots;
}

export async function readSymbol(config: Config, symbol: string, nowMs: number): Promise<MarketSnapshot> {
  let published: number | null = null;
  let updatedAt: string | null = null;
  let contractAddress: string | null = null;
  let multiplier: number | null = null;
  let pausedFeatures: string[] = [];
  let reasonPrefix = "";

  try {
    const quote = await fetchPublished(symbol);
    published = quote.published;
    updatedAt = quote.updatedAt;
    contractAddress = quote.contractAddress;
    multiplier = quote.multiplier;
    pausedFeatures = quote.pausedFeatures;
    if (published === null) reasonPrefix = "Coinbase list has no nav_price. ";
  } catch (error) {
    reasonPrefix = `published value request failed: ${errorText(error)}. `;
  }

  const listed = asAddress(contractAddress);
  const poolRead = await readPoolQuote({
    rpcUrl: config.rpcUrl,
    symbol,
    tokenAddress: listed ?? knownToken(symbol),
    maxTradeUsd: config.maxTradeUsd,
  });
  if (multiplier === null) multiplier = poolRead.multiplier;
  if (contractAddress === null) contractAddress = poolRead.contractAddress;

  const { fresh, staleReason } = feedFreshness({ network: config.network, published, updatedAt, nowMs });
  const base = { symbol, published, fresh, staleReason, contractAddress, multiplier, pausedFeatures, reasonPrefix };

  if (!poolRead.ok) {
    return { ...base, pool: null, poolAddress: null, roundTripBps: null, thresholdBps: null, poolMiss: poolRead.reason };
  }
  // Base Sepolia only (0 on mainnet): a labeled swing so testnet agents can be seen trading. See lib/testnetDemo.ts.
  const shift = demoShiftBps(config, nowMs);
  return {
    ...base,
    reasonPrefix: shift === 0 ? reasonPrefix : `${demoLabel(shift)}${reasonPrefix}`,
    pool: shiftedPrice(poolRead.price, shift),
    poolAddress: poolRead.pool,
    roundTripBps: poolRead.roundTripBps,
    thresholdBps: tradeThresholdBps(config.minGapBps, poolRead.roundTripBps),
    poolMiss: null,
  };
}

/** The rule's answer for one symbol. With holdings it is sized to one wallet; without, it is the market-only view. */
export function evaluate(snapshot: MarketSnapshot, holdings?: Holdings): Evaluation {
  if (snapshot.poolMiss !== null || snapshot.pool === null || snapshot.thresholdBps === null) {
    return {
      kind: "refuse",
      gapBps: null,
      reason: `${snapshot.reasonPrefix}${snapshot.poolMiss ?? "no pool price"}`.trim(),
      amountIn: null,
    };
  }
  const decision = decide({
    published: snapshot.published,
    pool: snapshot.pool,
    feedFresh: snapshot.fresh,
    staleReason: snapshot.staleReason,
    minGapBps: snapshot.thresholdBps,
    holdings,
  });
  const reason =
    snapshot.published === null
      ? (snapshot.reasonPrefix || decision.reason).trim()
      : `${snapshot.reasonPrefix}${decision.reason}`.trim();
  return { ...decision, reason };
}

/** A decision row for a symbol. Pass owner and wallet for a per-wallet row; leave them out for a market row. */
export function rowFor(
  snapshot: MarketSnapshot,
  evaluation: { kind: DecisionRow["kind"]; gapBps: number | null; reason: string },
  recordedAt: string,
  who?: { owner: string; agentWallet: string },
): Omit<DecisionRow, "id"> {
  return {
    recordedAt,
    symbol: snapshot.symbol,
    published: snapshot.published,
    pool: snapshot.pool,
    gapBps: evaluation.gapBps,
    kind: evaluation.kind,
    reason: evaluation.reason,
    txHash: null,
    contractAddress: snapshot.contractAddress,
    multiplier: snapshot.multiplier,
    roundTripBps: snapshot.roundTripBps,
    owner: who?.owner ?? null,
    agentWallet: who?.agentWallet ?? null,
  };
}

function asAddress(value: string | null): Address | null {
  if (!value) return null;
  try {
    return getAddress(value);
  } catch {
    return null;
  }
}

export function errorText(error: unknown): string {
  if (!(error instanceof Error)) return "unknown";
  const cause = error.cause;
  if (cause instanceof Error && cause.message) return `${error.message}: ${cause.message}`;
  return error.message;
}
