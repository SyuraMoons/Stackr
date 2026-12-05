export type DecisionRow = {
  id: number;
  recordedAt: string;
  symbol: string;
  published: number | null;
  pool: number | null;
  gapBps: number | null;
  kind: "buy" | "sell" | "refuse";
  reason: string;
  txHash: string | null;
  contractAddress?: string | null;
  multiplier?: number | null;
  roundTripBps?: number | null;
  /** Lowercased owner address. Null on the shared market rows the worker writes today. */
  owner?: string | null;
  /** Address of the agent wallet that acted. Null on shared market rows. */
  agentWallet?: string | null;
};

export type AgentId = "gap" | "research";

export type AgentWalletRow = {
  id: number;
  /** Lowercased owner address. */
  owner: string;
  agent: AgentId;
  /** Lowercased agent wallet address. */
  address: string;
  /** Name the wallet was created under at Coinbase, so it can be found again. */
  cdpName: string;
  network: string;
  createdAt: string;
};

export type LedgerRow = {
  id: number;
  walletId: number;
  kind: "deposit" | "withdrawal";
  /** Base units of `token`: 6 decimals for USDC, 8 for a stock token. */
  amount: bigint;
  /** Lowercased token address, or null for USDC. */
  token: string | null;
  txHash: string;
  recordedAt: string;
};

export type FillRow = {
  id: number;
  walletId: number;
  decisionId: number | null;
  side: "buy" | "sell";
  symbol: string;
  tokenAddress: string;
  /** USDC base units (6 decimals). */
  usdcAmount: bigint;
  /** Token base units (8 decimals for B20 tokens). */
  tokenAmount: bigint;
  /** Gas paid, in wei. Null when a paymaster covered it. */
  gasCostWei: bigint | null;
  txHash: string;
  recordedAt: string;
};
