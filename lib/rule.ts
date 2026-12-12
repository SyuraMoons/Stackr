export type DecisionKind = "buy" | "sell" | "refuse";

/** Below this much USDC a trade is not worth the gas, so it is refused. USDC base units (6 decimals). */
export const MIN_TRADE_USDC = 1_000_000n;

/** What one agent wallet holds, and the most it may trade at once. */
export type Holdings = {
  /** USDC base units (6 decimals). */
  usdcRaw: bigint;
  /** Stock token base units. */
  tokenRaw: bigint;
  tokenDecimals: number;
  /** Per-trade cap, USDC base units (6 decimals). */
  capUsdc: bigint;
  /**
   * Most of this token the wallet may hold, USDC base units (6 decimals), counted as in `costBasisUsdc`.
   * A buy is shrunk to fit under it, and refused once the position is there. Omit for no limit.
   */
  maxPositionUsdc?: bigint;
  /**
   * Net USDC this wallet has put into the token through its own fills (buys minus sells), USDC base units.
   * The position counts as the larger of this and its market value, so a falling price frees no room to buy more.
   */
  costBasisUsdc?: bigint;
};

export type Decision = {
  kind: DecisionKind;
  gapBps: number | null;
  reason: string;
  /**
   * Size of the swap in the input asset's base units: USDC for a buy, the stock token for a sell.
   * Null on a refusal, and null when no holdings were given (a market-only row).
   */
  amountIn: bigint | null;
};

export type RuleInput = {
  published: number | null;
  pool: number | null;
  feedFresh: boolean;
  /** Why the feed is not fresh, shown as the refusal reason. Defaults to "stale published value". */
  staleReason?: string | null;
  minGapBps: number;
  /** Omit for a market-only row. With it, the rule sells only what is held and buys only with the USDC on hand. */
  holdings?: Holdings;
};

/**
 * Pool below the published value is a buy. Pool above it is a sell.
 * The gap has to clear the cost threshold. A missing or stale number refuses.
 * With holdings, a sell needs tokens in the wallet and a buy needs USDC in it.
 */
export function decide(input: RuleInput): Decision {
  const { published, pool, feedFresh, staleReason, minGapBps, holdings } = input;

  if (published === null || pool === null) {
    return { kind: "refuse", gapBps: null, reason: "missing price", amountIn: null };
  }
  if (!(published > 0) || !(pool > 0)) {
    return { kind: "refuse", gapBps: null, reason: "non-positive price", amountIn: null };
  }

  const gapBps = ((pool - published) / published) * 10_000;
  const rounded = Math.round(gapBps);

  if (!feedFresh) {
    return { kind: "refuse", gapBps: rounded, reason: staleReason ?? "stale published value", amountIn: null };
  }

  if (gapBps <= -minGapBps) {
    const reason = "pool is cheaper than the published value by more than the cost";
    if (!holdings) return { kind: "buy", gapBps: rounded, reason, amountIn: null };
    const room = roomUnderPosition(holdings, pool);
    if (room !== null && room < MIN_TRADE_USDC) {
      return { kind: "refuse", gapBps: rounded, reason: "pool is cheap but the position limit for this token is reached (counting net USDC paid, losses included)", amountIn: null };
    }
    let amountIn = holdings.usdcRaw < holdings.capUsdc ? holdings.usdcRaw : holdings.capUsdc;
    if (amountIn < MIN_TRADE_USDC) {
      return { kind: "refuse", gapBps: rounded, reason: "pool is cheap but the wallet has no USDC to buy with", amountIn: null };
    }
    if (room !== null && room < amountIn) amountIn = room;
    return { kind: "buy", gapBps: rounded, reason, amountIn };
  }

  if (gapBps >= minGapBps) {
    const reason = "pool is richer than the published value by more than the cost";
    if (!holdings) return { kind: "sell", gapBps: rounded, reason, amountIn: null };
    const sized = sellAmount(holdings, pool);
    if (sized === null) {
      return { kind: "refuse", gapBps: rounded, reason: "pool is rich but the wallet holds less than $1 of this token to sell", amountIn: null };
    }
    return { kind: "sell", gapBps: rounded, reason, amountIn: sized };
  }

  return {
    kind: "refuse",
    gapBps: rounded,
    reason: "gap is inside the cost",
    amountIn: null,
  };
}

/** USDC still allowed into this token before the position limit, or null when there is no limit. */
export function roomUnderPosition(holdings: Holdings, poolPrice: number): bigint | null {
  if (holdings.maxPositionUsdc === undefined) return null;
  const priceMicro = BigInt(Math.round(poolPrice * 1_000_000));
  const unit = 10n ** BigInt(holdings.tokenDecimals);
  const marketUsdc = (holdings.tokenRaw * priceMicro) / unit;
  const basisUsdc = holdings.costBasisUsdc ?? 0n;
  const heldUsdc = marketUsdc > basisUsdc ? marketUsdc : basisUsdc;
  return holdings.maxPositionUsdc > heldUsdc ? holdings.maxPositionUsdc - heldUsdc : 0n;
}

/** Tokens to sell: all that are held, up to the cap's worth at the pool price. Null when that is dust. */
export function sellAmount(holdings: Holdings, poolPrice: number): bigint | null {
  const priceMicro = BigInt(Math.round(poolPrice * 1_000_000));
  if (priceMicro <= 0n || holdings.tokenRaw <= 0n) return null;
  const unit = 10n ** BigInt(holdings.tokenDecimals);
  const capTokens = (holdings.capUsdc * unit) / priceMicro;
  const amountIn = holdings.tokenRaw < capTokens ? holdings.tokenRaw : capTokens;
  const worthUsdc = (amountIn * priceMicro) / unit;
  return worthUsdc >= MIN_TRADE_USDC ? amountIn : null;
}
