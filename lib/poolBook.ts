import { createPublicClient, getAddress, http, parseAbi, zeroAddress, type Address } from "viem";
import { base } from "viem/chains";
import { bookTicks, buildBook, type Book } from "./bookMath";
import { CL_FACTORY, USDC, knownToken } from "./pool";

const TICK_SPACING = 10;
const USDC_DECIMALS = 6;
const BUCKETS = 25;
/** A book read is shared by every viewer for this long. */
const CACHE_MS = 5_000;

const factoryAbi = parseAbi([
  "function getPool(address tokenA, address tokenB, int24 tickSpacing) view returns (address)",
  "function tickSpacingToFee(int24 tickSpacing) view returns (uint24)",
]);

// Slipstream's `ticks()` returns a longer struct than Uniswap's. Only the first two fields are read, so the
// decode does not depend on the rest.
const poolAbi = parseAbi([
  "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, bool unlocked)",
  "function liquidity() view returns (uint128)",
  "function token0() view returns (address)",
  "function ticks(int24 tick) view returns (uint128 liquidityGross, int128 liquidityNet)",
]);

const tokenAbi = parseAbi(["function decimals() view returns (uint8)"]);

export type PoolBook = Book & {
  symbol: string;
  pool: Address;
  feeBps: number;
  readAt: string;
};

const cache = new Map<string, { at: number; book: PoolBook }>();

/** The pool's liquidity laid out as an order book. Read-only, cached for a few seconds per symbol. */
export async function readPoolBook(rpcUrl: string, symbol: string, nowMs: number = Date.now()): Promise<PoolBook> {
  const key = `${rpcUrl}|${symbol}`;
  const hit = cache.get(key);
  if (hit && nowMs - hit.at < CACHE_MS) return hit.book;

  const tokenAddress = knownToken(symbol);
  if (!tokenAddress) throw new Error("no contract address for this symbol");
  const token = getAddress(tokenAddress);
  const client = createPublicClient({ chain: base, transport: http(rpcUrl) });

  const pool = getAddress(
    await client.readContract({ address: CL_FACTORY, abi: factoryAbi, functionName: "getPool", args: [token, USDC, TICK_SPACING] }),
  );
  if (pool === zeroAddress) throw new Error("no USDC pool for this token");

  const [slot0, liquidity, token0, tokenDecimals, fee] = await Promise.all([
    client.readContract({ address: pool, abi: poolAbi, functionName: "slot0" }),
    client.readContract({ address: pool, abi: poolAbi, functionName: "liquidity" }),
    client.readContract({ address: pool, abi: poolAbi, functionName: "token0" }),
    client.readContract({ address: token, abi: tokenAbi, functionName: "decimals" }),
    client.readContract({ address: CL_FACTORY, abi: factoryAbi, functionName: "tickSpacingToFee", args: [TICK_SPACING] }),
  ]);

  const tick = slot0[1];
  const edges = bookTicks(tick, TICK_SPACING, BUCKETS);
  const rows = await client.multicall({
    allowFailure: false,
    contracts: edges.map((edge) => ({ address: pool, abi: poolAbi, functionName: "ticks" as const, args: [edge] as const })),
  });
  const liquidityNet = new Map<number, bigint>();
  edges.forEach((edge, index) => liquidityNet.set(edge, rows[index][1]));

  const built = buildBook({
    sqrtPriceX96: slot0[0],
    tick,
    liquidity,
    tickSpacing: TICK_SPACING,
    token0IsUsdc: getAddress(token0) === USDC,
    tokenDecimals,
    usdcDecimals: USDC_DECIMALS,
    feePips: Number(fee),
    liquidityNet,
    buckets: BUCKETS,
  });

  const book: PoolBook = { ...built, symbol, pool, feeBps: Number(fee) / 100, readAt: new Date(nowMs).toISOString() };
  cache.set(key, { at: nowMs, book });
  return book;
}
