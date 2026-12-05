const Q96 = 2n ** 96n;
const Q192 = Q96 * Q96;
const PRICE_SCALE = 10n ** 18n;

export type SqrtPrice = {
  sqrtPriceX96: bigint;
  token0IsUsdc: boolean;
  usdcDecimals: number;
  tokenDecimals: number;
};

/**
 * USDC per token from a Slipstream slot0 price.
 * `nav_price` is already a per-token reference, so this price is not multiplied again.
 */
export function usdcPerToken(price: SqrtPrice): number {
  const { sqrtPriceX96, token0IsUsdc, usdcDecimals, tokenDecimals } = price;
  if (sqrtPriceX96 <= 0n) return 0;

  const decDiff = tokenDecimals - usdcDecimals;
  const sqrt2 = sqrtPriceX96 * sqrtPriceX96;
  const scaled = token0IsUsdc
    ? scaleRatio(Q192, sqrt2, decDiff)
    : scaleRatio(sqrt2, Q192, decDiff);
  return Number(scaled) / Number(PRICE_SCALE);
}

/** USDC the active liquidity can fill before the price leaves the current tick. */
export function currentTickDepthUsdc(price: SqrtPrice & { liquidity: bigint; tickSpacing: number }): number {
  const { liquidity, sqrtPriceX96, tickSpacing, token0IsUsdc, usdcDecimals, tokenDecimals } = price;
  if (liquidity <= 0n || sqrtPriceX96 <= 0n || tickSpacing <= 0) return 0;

  const step = Math.sqrt(1.0001 ** tickSpacing);
  if (!(step > 1)) return 0;

  const qOverSqrt = Number(Q96) / Number(sqrtPriceX96);
  const sqrtOverQ = Number(sqrtPriceX96) / Number(Q96);
  const towardHigher = Number(liquidity) * qOverSqrt * ((step - 1) / step);
  const towardLower = Number(liquidity) * sqrtOverQ * (1 - 1 / step);
  const spot = usdcPerToken(price);
  if (!(spot > 0)) return 0;

  const usdcSide = token0IsUsdc ? towardHigher / 10 ** usdcDecimals : towardLower / 10 ** usdcDecimals;
  const tokenSide = token0IsUsdc
    ? (towardLower / 10 ** tokenDecimals) * spot
    : (towardHigher / 10 ** tokenDecimals) * spot;
  return Math.min(usdcSide, tokenSide);
}

/**
 * Cost of buying and selling `maxTradeUsd`, in basis points.
 * The fee is the pool fee charged each way. Impact is the move across the current tick.
 */
export function roundTripCostBps(input: {
  fee: number;
  depthUsdc: number;
  maxTradeUsd: number;
  tickSpacing: number;
}): number {
  if (!(input.depthUsdc > 0) || !(input.maxTradeUsd > 0) || input.maxTradeUsd > input.depthUsdc) {
    return Number.POSITIVE_INFINITY;
  }
  const feeBps = input.fee / 100;
  const widthBps = (1.0001 ** input.tickSpacing - 1) * 10_000;
  const impactBps = (input.maxTradeUsd / input.depthUsdc) * widthBps;
  return 2 * feeBps + 2 * impactBps;
}

/** The configured gap stays the floor. A wider measured round trip raises it. */
export function tradeThresholdBps(minGapBps: number, roundTripBps: number): number {
  if (!Number.isFinite(roundTripBps)) return Number.POSITIVE_INFINITY;
  return Math.max(minGapBps, Math.ceil(roundTripBps));
}

/**
 * Share multiplier as a human number. The token list already scales the wad.
 * An onchain `uiMultiplier()` is still a wad, so values at 1e12 or above are divided by 1e18.
 */
export function humanMultiplier(value: number | string | bigint | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "bigint") {
    if (value <= 0n) return null;
    const wad = 10n ** 18n;
    return Number(value / wad) + Number(value % wad) / 1e18;
  }
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return parsed >= 1e12 ? parsed / 1e18 : parsed;
}

function scaleRatio(numerator: bigint, denominator: bigint, decDiff: number): bigint {
  if (decDiff >= 0) {
    return (numerator * 10n ** BigInt(decDiff) * PRICE_SCALE) / denominator;
  }
  return (numerator * PRICE_SCALE) / (denominator * 10n ** BigInt(-decDiff));
}
