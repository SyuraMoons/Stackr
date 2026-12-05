import type { DecisionRow } from "./types";

export type AgentId = "gap" | "research";

export type AgentStatus = "live" | "pool-unwired" | "not-built";

export type AgentDef = {
  id: AgentId;
  name: string;
  summary: string;
  runnable: boolean;
};

export const AGENTS: AgentDef[] = [
  {
    id: "gap",
    name: "Gap agent",
    summary:
      "Compares Coinbase's published value with the Base pool price. Buys or sells the connected wallet's USDC only when the gap covers the cost, and otherwise records a refusal.",
    runnable: true,
  },
  {
    id: "research",
    name: "Research agent",
    summary:
      "Keeps a paper book. Scores filings, daily prices, and primary-source events, then proposes buy, sell, or wait. It never moves the wallet.",
    runnable: false,
  },
];

export function findAgent(id: string): AgentDef | null {
  return AGENTS.find((agent) => agent.id === id.toLowerCase()) ?? null;
}

export function agentStatus(id: AgentId, poolUnwired: boolean): AgentStatus {
  if (id === "research") return "not-built";
  return poolUnwired ? "pool-unwired" : "live";
}

export function statusWord(status: AgentStatus): string {
  if (status === "live") return "Live";
  if (status === "pool-unwired") return "Pool not wired";
  return "Not built yet";
}

export type BookSummary = {
  total: number;
  buy: number;
  sell: number;
  refuse: number;
  last: DecisionRow | null;
};

/** Counts only what the rows hold. An empty list gives zeros and no last row. */
export function summarizeBook(rows: DecisionRow[]): BookSummary {
  let buy = 0;
  let sell = 0;
  let refuse = 0;
  let last: DecisionRow | null = null;
  for (const row of rows) {
    if (row.kind === "buy") buy += 1;
    else if (row.kind === "sell") sell += 1;
    else refuse += 1;
    if (!last || row.recordedAt > last.recordedAt) last = row;
  }
  return { total: rows.length, buy, sell, refuse, last };
}
