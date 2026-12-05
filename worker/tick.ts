import "./env";
import { getAddress, type Address } from "viem";
import { loadConfig } from "../lib/config";
import { insertDecision } from "../lib/db";
import { knownToken, readPoolQuote } from "../lib/pool";
import { tradeThresholdBps } from "../lib/poolMath";
import { fetchPublished } from "../lib/quotes";
import { decide, type DecisionKind } from "../lib/rule";
import type { DecisionRow } from "../lib/types";

const STALE_MS = 24 * 60 * 60 * 1000;

export async function tick(): Promise<number> {
  const config = loadConfig();
  const recordedAt = new Date().toISOString();
  let wrote = 0;
  let cleared = 0;

  for (const symbol of config.watchlist) {
    const row = await quoteSymbol(config, symbol, recordedAt);
    insertDecision(config.databasePath, row);
    if (row.kind === "buy" || row.kind === "sell") cleared += 1;
    wrote += 1;
    console.log(`${symbol} ${row.kind}: ${row.reason}`);
  }

  console.log(`gaps that clear a round trip: ${cleared} of ${wrote}`);
  return wrote;
}

async function quoteSymbol(
  config: ReturnType<typeof loadConfig>,
  symbol: string,
  recordedAt: string,
): Promise<Omit<DecisionRow, "id">> {
  let published: number | null = null;
  let updatedAt: string | null = null;
  let contractAddress: string | null = null;
  let multiplier: number | null = null;
  let reasonPrefix = "";

  try {
    const quote = await fetchPublished(symbol);
    published = quote.published;
    updatedAt = quote.updatedAt;
    contractAddress = quote.contractAddress;
    multiplier = quote.multiplier;
    if (published === null) reasonPrefix = "Coinbase list has no nav_price. ";
  } catch (error) {
    reasonPrefix = `published value request failed: ${errorText(error)}. `;
  }

  const listed = asAddress(contractAddress);
  const poolRead = await readPoolQuote({
    rpcUrl: config.rpcUrl,
    symbol,
    tokenAddress: listed ?? knownToken(symbol),
    maxTradeUsd: config.maxTradeUsd,
  });
  if (multiplier === null) multiplier = poolRead.multiplier;
  if (contractAddress === null) contractAddress = poolRead.contractAddress;

  const base = {
    recordedAt,
    symbol,
    published,
    txHash: null,
    contractAddress,
    multiplier,
  };

  if (!poolRead.ok) {
    return {
      ...base,
      pool: null,
      gapBps: null,
      kind: "refuse",
      reason: `${reasonPrefix}${poolRead.reason}`.trim(),
      roundTripBps: null,
    };
  }

  const fresh = updatedAt !== null && Date.now() - Date.parse(updatedAt) <= STALE_MS;
  const decision = decide({
    published,
    pool: poolRead.price,
    feedFresh: published === null ? false : fresh,
    minGapBps: tradeThresholdBps(config.minGapBps, poolRead.roundTripBps),
  });
  const kind: DecisionKind = decision.kind;
  const reason = published === null ? (reasonPrefix || decision.reason).trim() : `${reasonPrefix}${decision.reason}`.trim();

  return {
    ...base,
    pool: poolRead.price,
    gapBps: decision.gapBps,
    kind,
    reason,
    roundTripBps: poolRead.roundTripBps,
  };
}

function asAddress(value: string | null): Address | null {
  if (!value) return null;
  try {
    return getAddress(value);
  } catch {
    return null;
  }
}

function errorText(error: unknown): string {
  if (!(error instanceof Error)) return "unknown";
  const cause = error.cause;
  if (cause instanceof Error && cause.message) return `${error.message}: ${cause.message}`;
  return error.message;
}

const isDirectRun = process.argv[1]?.includes("worker/tick");
if (isDirectRun) {
  tick()
    .then((count) => {
      console.log(`recorded ${count}`);
    })
    .catch((error: unknown) => {
      console.error(error);
      process.exit(1);
    });
}
