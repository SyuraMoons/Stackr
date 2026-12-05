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
};
