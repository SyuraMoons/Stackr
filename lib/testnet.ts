import { createWalletClient, getAddress, http, parseAbi, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import type { Config } from "./config";
import { microPrice } from "./guard";
import type { MarketSnapshot } from "./market";
import { networkInfo } from "./network";
import { publicClientFor } from "./balances";

/**
 * Base Sepolia only. The mock router (contracts/src/MockMetarouter.sol) fills at a price its owner sets.
 * Each tick, before any wallet runs, this pushes the mainnet pool price the agents just read, and maps the
 * mainnet pool address (the one the guard allows) to the mock token. Mainnet never loads this file.
 */

export const mockRouterAbi = parseAbi([
  "function setPool(address pool, address token)",
  "function setPrices(address[] tokens, uint256[] prices)",
  "function seed(address token, address to, uint256 value)",
  "function poolToken(address pool) view returns (address)",
  "function priceMicro(address token) view returns (uint256)",
  "function priceUpdatedAt(address token) view returns (uint256)",
  "function feeBps() view returns (uint256)",
  "function owner() view returns (address)",
]);

export type SyncResult = { pushed: string[]; mapped: string[]; skipped: string[]; unchanged: string[]; hash: Hex | null };

/** A price closer than this to the one on the router is not pushed again, which saves the oracle's gas. */
export const PUSH_MIN_MOVE_BPS = 10n;
/** Pushed anyway after this long, so the router's timestamp shows the feed is alive. */
export const PUSH_MAX_AGE_SECONDS = 60n * 60n;

/** True when the router's price should be replaced: never set, moved enough, or too old. */
export function needsPush(onChain: bigint, updatedAt: bigint, next: bigint, nowSeconds: bigint): boolean {
  if (onChain === 0n) return true;
  if (nowSeconds - updatedAt >= PUSH_MAX_AGE_SECONDS) return true;
  const diff = next > onChain ? next - onChain : onChain - next;
  return diff * 10_000n >= onChain * PUSH_MIN_MOVE_BPS;
}

export function oracleKey(env: NodeJS.ProcessEnv = process.env): Hex | null {
  const key = env.TESTNET_ORACLE_KEY?.trim();
  return key && /^0x[0-9a-fA-F]{64}$/.test(key) ? (key as Hex) : null;
}

export async function syncMockPrices(config: Config, market: MarketSnapshot[]): Promise<SyncResult> {
  if (config.network !== "base-sepolia") throw new Error("syncMockPrices runs on base-sepolia only.");
  const key = oracleKey();
  if (!key) throw new Error("TESTNET_ORACLE_KEY is not set, so the mock router's prices were not updated.");
  const info = networkInfo(config);
  if (!info.router) throw new Error("AERODROME_CL_ROUTER is not set to the mock router.");
  const router = info.router;

  const client = publicClientFor(info);
  const account = privateKeyToAccount(key);
  const wallet = createWalletClient({ account, chain: info.chain, transport: http(info.rpcUrl) });

  const result: SyncResult = { pushed: [], mapped: [], skipped: [], unchanged: [], hash: null };
  const now = BigInt(Math.floor(Date.now() / 1000));
  const tokens: Address[] = [];
  const prices: bigint[] = [];

  for (const snapshot of market) {
    const token = info.tokens.find((candidate) => candidate.symbol === snapshot.symbol);
    const price = microPrice(snapshot.pool);
    if (!token || price === null || !snapshot.poolAddress) {
      result.skipped.push(snapshot.symbol);
      continue;
    }
    const pool = getAddress(snapshot.poolAddress);
    const mapped = (await client.readContract({
      address: router,
      abi: mockRouterAbi,
      functionName: "poolToken",
      args: [pool],
    })) as Address;
    if (mapped.toLowerCase() !== token.address.toLowerCase()) {
      const hash = await wallet.writeContract({ address: router, abi: mockRouterAbi, functionName: "setPool", args: [pool, token.address] });
      await client.waitForTransactionReceipt({ hash });
      result.mapped.push(snapshot.symbol);
    }
    const [onChain, updatedAt] = (await Promise.all([
      client.readContract({ address: router, abi: mockRouterAbi, functionName: "priceMicro", args: [token.address] }),
      client.readContract({ address: router, abi: mockRouterAbi, functionName: "priceUpdatedAt", args: [token.address] }),
    ])) as [bigint, bigint];
    if (!needsPush(onChain, updatedAt, price, now)) {
      result.unchanged.push(snapshot.symbol);
      continue;
    }
    tokens.push(token.address);
    prices.push(price);
    result.pushed.push(snapshot.symbol);
  }

  if (tokens.length > 0) {
    const hash = await wallet.writeContract({ address: router, abi: mockRouterAbi, functionName: "setPrices", args: [tokens, prices] });
    const receipt = await client.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error(`setPrices reverted (${hash}).`);
    result.hash = hash;
  }
  return result;
}
