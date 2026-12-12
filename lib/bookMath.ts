/**
 * An order book read off a concentrated-liquidity pool (Uniswap V3 / Aerodrome Slipstream).
 *
 * The pool holds the stock for sale in the ticks above its price when the stock is token0 (below it when the
 * stock is token1), and USDC waiting to buy on the other side. Each tick-spacing bucket becomes one level:
 * `shares` is the stock in it, `usd` is the USDC that fills it, and `price` is `usd / shares` with the pool fee on.
 */

const Q96 = 2 ** 96;

export type BookLevel = {
  /** USDC per share, fee included: what a taker pays on an ask and gets on a bid. */
  price: number;
  shares: number;
  /** USDC to take this whole level, before the fee. */
  usd: number;
  /** USDC from the best price out to and including this level. */
  cumUsd: number;
};

export type Book = {
  /** USDC per share at the pool's current price, no fee. */
  mid: number;
  /** Lowest price first. */
  asks: BookLevel[];
  /** Highest price first. */
  bids: BookLevel[];
};

export type BookInput = {
  sqrtPriceX96: bigint;
  tick: number;
  /** Liquidity active at the current tick. */
  liquidity: bigint;
  tickSpacing: number;
  token0IsUsdc: boolean;
  tokenDecimals: number;
  usdcDecimals: number;
  /** Pool fee in millionths, e.g. 500 is 0.05%. */
  feePips: number;
  /** liquidityNet at each initialised tick. A tick that is missing counts as zero. */
  liquidityNet: ReadonlyMap<number, bigint>;
  /** Buckets to walk each side of the price. */
  buckets: number;
};

/** The ticks `buildBook` will ask for: the bucket edges `buckets` steps out each way. */
export function bookTicks(tick: number, tickSpacing: number, buckets: number): number[] {
  const lower = Math.floor(tick / tickSpacing) * tickSpacing;
  const ticks: number[] = [];
  for (let step = 0; step <= buckets; step += 1) {
    ticks.push(lower + (step + 1) * tickSpacing, lower - step * tickSpacing);
  }
  return ticks;
}

function sqrtAt(tick: number): number {
  return 1.0001 ** (tick / 2);
}

export function buildBook(input: BookInput): Book {
  const { tick, tickSpacing, token0IsUsdc, tokenDecimals, usdcDecimals, feePips, liquidityNet, buckets } = input;
  const sqrtCur = Number(input.sqrtPriceX96) / Q96;
  const fee = feePips / 1_000_000;
  const decScale = 10 ** (tokenDecimals - usdcDecimals);
  const mid = (token0IsUsdc ? 1 / (sqrtCur * sqrtCur) : sqrtCur * sqrtCur) * decScale;

  // Token amounts in a range of sqrt prices at liquidity L, in whole units of each token.
  const amounts = (liquidity: number, sa: number, sb: number) => {
    const token0 = (liquidity * (1 / sa - 1 / sb)) / 10 ** (token0IsUsdc ? usdcDecimals : tokenDecimals);
    const token1 = (liquidity * (sb - sa)) / 10 ** (token0IsUsdc ? tokenDecimals : usdcDecimals);
    return token0IsUsdc ? { usd: token0, shares: token1 } : { usd: token1, shares: token0 };
  };

  const lower = Math.floor(tick / tickSpacing) * tickSpacing;
  // Above the price the pool holds token0, below it token1. The stock is the one that is for sale.
  const upIsAsks = !token0IsUsdc;

  const walk = (direction: 1 | -1): BookLevel[] => {
    const levels: BookLevel[] = [];
    let liquidity = Number(input.liquidity);
    let from = sqrtCur;
    let edge = direction === 1 ? lower + tickSpacing : lower;
    let cum = 0;
    for (let step = 0; step < buckets; step += 1) {
      const to = sqrtAt(edge);
      const [sa, sb] = direction === 1 ? [from, to] : [to, from];
      if (liquidity > 0 && sb > sa) {
        const { usd, shares } = amounts(liquidity, sa, sb);
        if (usd > 0 && shares > 0) {
          cum += usd;
          const isAsk = direction === 1 ? upIsAsks : !upIsAsks;
          const raw = usd / shares;
          levels.push({ price: isAsk ? raw * (1 + fee) : raw * (1 - fee), shares, usd, cumUsd: cum });
        }
      }
      const net = Number(liquidityNet.get(edge) ?? 0n);
      liquidity = Math.max(0, direction === 1 ? liquidity + net : liquidity - net);
      from = to;
      edge += direction * tickSpacing;
    }
    return levels;
  };

  const up = walk(1);
  const down = walk(-1);
  const asks = upIsAsks ? up : down;
  const bids = upIsAsks ? down : up;
  // The walk goes outward from the price, so asks rise and bids fall when the sides are the right way round.
  // With token0 as USDC the "up" walk moves to lower dollar prices, so asks come out high-to-low: sort them.
  asks.sort((a, b) => a.price - b.price);
  bids.sort((a, b) => b.price - a.price);
  rebuildCumulative(asks);
  rebuildCumulative(bids);
  return { mid, asks, bids };
}

function rebuildCumulative(levels: BookLevel[]): void {
  let cum = 0;
  for (const level of levels) {
    cum += level.usd;
    level.cumUsd = cum;
  }
}
