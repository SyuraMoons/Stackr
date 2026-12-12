import { createPublicClient, erc20Abi, formatUnits, http, parseAbi, type Address, type PublicClient } from "viem";
import type { NetworkInfo } from "./network";
import { USDC_DECIMALS } from "./network";

const stockAbi = parseAbi(["function balanceOfUI(address account) view returns (uint256)"]);

export type WalletBalances = {
  eth: { raw: string; ui: string };
  usdc: { raw: string; ui: string };
  tokens: { symbol: string; address: Address; raw: string; ui: string; shares: string | null }[];
};

export function publicClientFor(info: NetworkInfo): PublicClient {
  return createPublicClient({ chain: info.chain, transport: http(info.rpcUrl) });
}

/** ETH for gas, USDC, and every watched token, in one RPC round trip. */
export async function readBalances(info: NetworkInfo, wallet: Address, client = publicClientFor(info)): Promise<WalletBalances> {
  const contracts = [
    { address: info.usdc, abi: erc20Abi, functionName: "balanceOf", args: [wallet] } as const,
    ...info.tokens.flatMap((token) => [
      { address: token.address, abi: erc20Abi, functionName: "balanceOf", args: [wallet] } as const,
      { address: token.address, abi: stockAbi, functionName: "balanceOfUI", args: [wallet] } as const,
    ]),
  ];
  const [eth, results] = await Promise.all([
    client.getBalance({ address: wallet }),
    client.multicall({ contracts, allowFailure: true }),
  ]);

  const usdcResult = results[0];
  if (usdcResult.status !== "success") throw new Error("Could not read the USDC balance.");
  const usdc = usdcResult.result as bigint;

  const tokens = info.tokens.map((token, index) => {
    const raw = results[1 + index * 2];
    const ui = results[2 + index * 2];
    if (raw.status !== "success") throw new Error(`Could not read the ${token.symbol} balance.`);
    const units = raw.result as bigint;
    return {
      symbol: token.symbol,
      address: token.address,
      raw: units.toString(),
      ui: formatUnits(units, token.decimals),
      // What the wallet shows as shares. Null when the token has no UI balance.
      shares: ui.status === "success" ? formatUnits(ui.result as bigint, token.decimals) : null,
    };
  });

  return {
    eth: { raw: eth.toString(), ui: formatUnits(eth, 18) },
    usdc: { raw: usdc.toString(), ui: formatUnits(usdc, USDC_DECIMALS) },
    tokens,
  };
}
