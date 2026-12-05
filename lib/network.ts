import { getAddress, type Address, type Chain } from "viem";
import { base, baseSepolia } from "viem/chains";
import type { Config, NetworkId } from "./config";
import { knownToken, USDC } from "./pool";

/** Base Sepolia USDC (Circle's test deployment). */
export const BASE_SEPOLIA_USDC: Address = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";

export const STOCK_TOKEN_DECIMALS = 8;
export const USDC_DECIMALS = 6;

export type WalletToken = { symbol: string; address: Address; decimals: number };

export type NetworkInfo = {
  id: NetworkId;
  chain: Chain;
  rpcUrl: string;
  usdc: Address;
  tokens: WalletToken[];
  /** Aerodrome Slipstream router. Null until `AERODROME_CL_ROUTER` is set, and swaps are refused meanwhile. */
  router: Address | null;
};

/**
 * Everything wallet code needs to know about the chain. The watchlist decides which stock tokens exist.
 * On any network a symbol's address can be overridden with TOKEN_<SYMBOL>, e.g. a mock tNVDAc on Sepolia.
 */
export function networkInfo(config: Config, env: NodeJS.ProcessEnv = process.env): NetworkInfo {
  const mainnet = config.network === "base";
  const tokens: WalletToken[] = [];
  for (const symbol of config.watchlist) {
    const override = env[`TOKEN_${symbol.toUpperCase()}`];
    const raw = override || (mainnet ? knownToken(symbol) : null);
    if (!raw) continue;
    tokens.push({ symbol, address: getAddress(raw), decimals: STOCK_TOKEN_DECIMALS });
  }

  const routerRaw = env.AERODROME_CL_ROUTER;
  return {
    id: config.network,
    chain: mainnet ? base : baseSepolia,
    rpcUrl: config.walletRpcUrl,
    usdc: getAddress(env.USDC_ADDRESS || (mainnet ? USDC : BASE_SEPOLIA_USDC)),
    tokens,
    router: routerRaw ? getAddress(routerRaw) : null,
  };
}

export function findToken(info: NetworkInfo, symbol: string): WalletToken | null {
  return info.tokens.find((token) => token.symbol === symbol) ?? null;
}
