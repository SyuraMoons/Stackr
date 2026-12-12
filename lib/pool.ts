import { createPublicClient, getAddress, http, parseAbi, zeroAddress, type Address } from "viem";
import { base } from "viem/chains";
import { currentTickDepthUsdc, humanMultiplier, roundTripCostBps, usdcPerToken } from "./poolMath";

/** Aerodrome Slipstream factory used by the NVDAc, TSLAc, and AAPLc USDC pools. */
export const CL_FACTORY: Address = "0x9CB220581b91b0C83223012FE69688b92aD07a76";
export const USDC: Address = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const TICK_SPACING = 10;
const USDC_DECIMALS = 6;

/**
 * Addresses whose `symbol()` matched on Base mainnet on 4 Dec 2026.
 * Used only when the token list does not return an address. `symbol()` is checked again before a quote.
 */
const KNOWN_TOKENS: Record<string, Address> = {
  NVDAc: "0xb20000000000000000000078ee7ce2fE4908108C",
  TSLAc: "0xb2000000000000000000001e800a7f5189430cD0",
  AAPLc: "0xb200000000000000000000C2e324d24d7eEcd1fb",
};

const factoryAbi = parseAbi([
  "function getPool(address tokenA, address tokenB, int24 tickSpacing) view returns (address)",
  "function tickSpacingToFee(int24 tickSpacing) view returns (uint24)",
]);

const poolAbi = parseAbi([
  "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, bool unlocked)",
  "function liquidity() view returns (uint128)",
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function tickSpacing() view returns (int24)",
]);

const tokenAbi = parseAbi([
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function uiMultiplier() view returns (uint256)",
]);

export type PoolQuote = {
  ok: true;
  contractAddress: Address;
  /** The token's USDC pool. The router is given this address, and the guard allows only it. */
  pool: Address;
  price: number;
  roundTripBps: number;
  multiplier: number | null;
};

export type PoolMiss = {
  ok: false;
  contractAddress: Address | null;
  reason: string;
  multiplier: number | null;
};

export function knownToken(symbol: string): Address | null {
  return KNOWN_TOKENS[symbol] ?? null;
}

/**
 * Current USDC price of one token, and the round-trip cost of `maxTradeUsd`.
 * A tick that cannot fill that size is ignored. This does not send a swap.
 */
export async function readPoolQuote(input: {
  rpcUrl: string;
  symbol: string;
  tokenAddress: Address | null;
  maxTradeUsd: number;
}): Promise<PoolQuote | PoolMiss> {
  if (!input.tokenAddress) {
    return { ok: false, contractAddress: null, multiplier: null, reason: "no contract address for this symbol" };
  }

  const client = baseClient(input.rpcUrl);
  let token: Address;
  try {
    token = getAddress(input.tokenAddress);
  } catch {
    return { ok: false, contractAddress: null, multiplier: null, reason: "contract address is not an address" };
  }

  try {
    const [symbol, decimals, multiplier] = await Promise.all([
      client.readContract({ address: token, abi: tokenAbi, functionName: "symbol" }),
      client.readContract({ address: token, abi: tokenAbi, functionName: "decimals" }),
      readMultiplier(client, token),
    ]);

    if (symbol !== input.symbol) {
      return {
        ok: false,
        contractAddress: token,
        multiplier,
        reason: `onchain symbol is ${symbol}, not ${input.symbol}`,
      };
    }

    const pool = await client.readContract({
      address: CL_FACTORY,
      abi: factoryAbi,
      functionName: "getPool",
      args: [token, USDC, TICK_SPACING],
    });
    if (getAddress(pool) === zeroAddress) {
      return { ok: false, contractAddress: token, multiplier, reason: "no USDC pool for this token" };
    }

    const [slot0, liquidity, token0, token1, spacing, fee] = await Promise.all([
      client.readContract({ address: pool, abi: poolAbi, functionName: "slot0" }),
      client.readContract({ address: pool, abi: poolAbi, functionName: "liquidity" }),
      client.readContract({ address: pool, abi: poolAbi, functionName: "token0" }),
      client.readContract({ address: pool, abi: poolAbi, functionName: "token1" }),
      client.readContract({ address: pool, abi: poolAbi, functionName: "tickSpacing" }),
      client.readContract({
        address: CL_FACTORY,
        abi: factoryAbi,
        functionName: "tickSpacingToFee",
        args: [TICK_SPACING],
      }),
    ]);

    const token0IsUsdc = getAddress(token0) === USDC;
    const other = token0IsUsdc ? getAddress(token1) : getAddress(token0);
    if (!token0IsUsdc && getAddress(token1) !== USDC) {
      return { ok: false, contractAddress: token, multiplier, reason: "pool is not this token against USDC" };
    }
    if (other !== token) {
      return { ok: false, contractAddress: token, multiplier, reason: "pool is not this token against USDC" };
    }
    if (liquidity === 0n) {
      return { ok: false, contractAddress: token, multiplier, reason: "pool has no active liquidity" };
    }

    const sqrtPriceX96 = slot0[0];
    const quote = {
      sqrtPriceX96,
      token0IsUsdc,
      usdcDecimals: USDC_DECIMALS,
      tokenDecimals: decimals,
    };
    const price = usdcPerToken(quote);
    const depthUsdc = currentTickDepthUsdc({
      ...quote,
      liquidity,
      tickSpacing: spacing,
    });
    if (!(price > 0)) {
      return { ok: false, contractAddress: token, multiplier, reason: "pool price is not positive" };
    }
    if (depthUsdc < input.maxTradeUsd) {
      return {
        ok: false,
        contractAddress: token,
        multiplier,
        reason: `pool cannot fill ${input.maxTradeUsd} USDC`,
      };
    }

    return {
      ok: true,
      contractAddress: token,
      pool: getAddress(pool),
      price,
      roundTripBps: roundTripCostBps({
        fee,
        depthUsdc,
        maxTradeUsd: input.maxTradeUsd,
        tickSpacing: spacing,
      }),
      multiplier,
    };
  } catch (error) {
    return {
      ok: false,
      contractAddress: token,
      multiplier: null,
      reason: `pool read failed: ${error instanceof Error ? error.message : "unknown"}`,
    };
  }
}

function baseClient(rpcUrl: string) {
  return createPublicClient({ chain: base, transport: http(rpcUrl) });
}

async function readMultiplier(client: ReturnType<typeof baseClient>, token: Address): Promise<number | null> {
  try {
    const wad = await client.readContract({ address: token, abi: tokenAbi, functionName: "uiMultiplier" });
    return humanMultiplier(wad);
  } catch {
    return null;
  }
}
