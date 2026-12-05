import { getAddress, parseUnits, type Address, type Hex } from "viem";
import type { Config } from "./config";
import type { GuardContext } from "./guard";
import { USDC_DECIMALS, type NetworkInfo } from "./network";

/**
 * The guard's view of one agent wallet. `prices` maps a symbol to USDC per token from this tick.
 * A withdrawal needs no prices, so leave them out; a swap or approval is refused for a token with none.
 */
export function guardContextFor(input: {
  info: NetworkInfo;
  config: Config;
  owner: string;
  agentWallet: string;
  prices?: Record<string, number | null>;
  /** Maps a symbol to its USDC pool address from this tick. A swap is refused for a token with none. */
  pools?: Record<string, Address | null>;
  nowSeconds?: number;
}): GuardContext {
  const { info, config } = input;
  return {
    owner: getAddress(input.owner),
    agentWallet: getAddress(input.agentWallet),
    usdc: info.usdc,
    tokens: info.tokens.map((token) => ({
      ...token,
      priceUsdc: input.prices?.[token.symbol] ?? null,
      pool: input.pools?.[token.symbol] ?? null,
    })),
    router: info.router,
    maxTradeUsdc: parseUnits(String(config.maxTradeUsd), USDC_DECIMALS),
    maxSlippageBps: config.maxSlippageBps,
    nowSeconds: input.nowSeconds ?? Math.floor(Date.now() / 1000),
    dataSuffix: (config.builderCodeSuffix as Hex | null) ?? null,
  };
}
