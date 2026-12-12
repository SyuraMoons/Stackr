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
  return isChainId(value, BASE_CHAIN_ID);
}

export const BASE_SEPOLIA_CHAIN_ID = 84532;

/** Circle's test USDC on Base Sepolia. Six decimals. Same address as BASE_SEPOLIA_USDC in lib/network.ts. */
export const BASE_SEPOLIA_USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";

export type ChainRequest = {
  chainId: `0x${string}`;
  chainName: string;
  nativeCurrency: { name: string; symbol: string; decimals: number };
  rpcUrls: readonly string[];
  blockExplorerUrls: readonly string[];
};

/** The chain whose USDC the signed-in wallet's balance is read on. Sign-in itself is always on Base. */
export type WalletChain = { id: number; name: string; usdc: string; request: ChainRequest };

export function walletChain(network: "base" | "base-sepolia"): WalletChain {
  if (network === "base-sepolia") {
    return {
      id: BASE_SEPOLIA_CHAIN_ID,
      name: "Base Sepolia",
      usdc: BASE_SEPOLIA_USDC,
      request: {
        chainId: "0x14a34",
        chainName: "Base Sepolia",
        nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
        rpcUrls: ["https://sepolia.base.org"],
        blockExplorerUrls: ["https://sepolia.basescan.org"],
      },
    };
  }
  return { id: BASE_CHAIN_ID, name: "Base", usdc: BASE_USDC, request: baseChainRequest };
}

export function isChainId(value: unknown, id: number): boolean {
  if (typeof value === "number") return value === id;
  if (typeof value !== "string") return false;
  const text = value.trim().toLowerCase();
  if (!/^0x[0-9a-f]+$/.test(text)) return false;
  return Number.parseInt(text, 16) === id;
}
