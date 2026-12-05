export const BASE_CHAIN_ID = 8453;
export const BASE_CHAIN_HEX = "0x2105";

/** Circle USDC on Base. Six decimals. */
export const BASE_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

export const baseChainRequest = {
  chainId: BASE_CHAIN_HEX,
  chainName: "Base",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: ["https://mainnet.base.org"],
  blockExplorerUrls: ["https://basescan.org"],
} as const;

export function isBaseChainId(value: unknown): boolean {
  if (typeof value === "number") return value === BASE_CHAIN_ID;
  if (typeof value !== "string") return false;
  const text = value.trim().toLowerCase();
  if (!/^0x[0-9a-f]+$/.test(text)) return false;
  return Number.parseInt(text, 16) === BASE_CHAIN_ID;
}
