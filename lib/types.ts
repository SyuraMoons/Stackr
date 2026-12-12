export type DecisionRow = {
  id: number;
  recordedAt: string;
  symbol: string;
  published: number | null;
  pool: number | null;
  gapBps: number | null;
  /** `wait` is the research agent's answer when a gate fails. The gap agent only writes buy, sell, or refuse. */
  kind: "buy" | "sell" | "refuse" | "wait";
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
  /** Last block whose USDC transfers were scanned for deposits. Null until the first scan. */
  scannedBlock: number | null;
  /** When the owner paused this agent. Null while it may trade. Withdrawals and deposits work either way. */
  pausedAt: string | null;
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

export type GateResult = {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
};

/** What the research agent stored next to a decision row (RESEARCH_AGENT.md, "What a row stores"). */
export type ResearchRow = {
  decisionId: number;
  fcs: number;
  tcs: number;
  /** Null when sentiment is unknown, which blocks a new buy. */
  ss: number | null;
  ids: number;
  /** Share of the composite's weight that was observed, 0 to 1. */
  coverage: number;
  gates: GateResult[];
  /** What the scores proposed before the gates and the execution check had their say. */
  proposed: "buy" | "sell" | "wait";
  /** Written after the decision was final. It never feeds back into a score or a gate. */
  thesis: string | null;
  filingIds: string[];
};
