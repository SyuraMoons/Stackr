import { readBalances } from "@/lib/balances";
import { loadConfig } from "@/lib/config";
import { syncDeposits } from "@/lib/deposits";
import {
  decisionsForWallet,
  fillsForWallet,
  latestPerSymbol,
  ledgerForWallet,
  marketRowAfter,
  marketRowAtOrBefore,
  researchReportsForWallet,
} from "@/lib/db";
import { computePositions } from "@/lib/positions";
import { computeTreasury, treasuryWire } from "@/lib/treasury";
import { isResponse, jsonError, jsonOk, parseAgent, routeContext, walletOr404 } from "@/lib/walletRoute";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Params = { params: Promise<{ agent: string }> };

/** Everything the treasury page shows for the signed-in owner's wallet: money in and out, holdings, fills, decisions. */
export async function GET(request: Request, { params }: Params) {
  const context = await routeContext(request, false);
  if (isResponse(context)) return context;
  const agent = parseAgent((await params).agent);
  if (!agent) return jsonError(400, "agent must be gap or research.");
  const wallet = walletOr404(context, agent);
  if (isResponse(wallet)) return wallet;

  const config = loadConfig();
  const path = context.databasePath;

  let depositNote: string | null = null;
  try {
    await syncDeposits(path, context.network, wallet);
  } catch (error) {
    console.error("deposit scan failed", error);
    depositNote = "Deposits could not be scanned just now, so USDC in may be out of date.";
  }

  let balances;
  try {
    balances = await readBalances(context.network, wallet.address as `0x${string}`);
  } catch (error) {
    console.error("read balances failed", error);
    return jsonError(502, "Could not read the balance from the chain. Try again.");
  }

  const traded = context.network.tokens.map((token) => token.symbol);
  const baselineNames = agent === "gap" ? traded : config.researchSymbols.filter((symbol) => traded.includes(symbol));
  const publishedNow = Object.fromEntries(
    latestPerSymbol(path, traded).map((row) => [row.symbol, row.published]),
  ) as Record<string, number | null>;
  const symbolByToken = Object.fromEntries(context.network.tokens.map((token) => [token.address.toLowerCase(), token.symbol]));

  const ledger = ledgerForWallet(path, wallet.id);
  const fills = fillsForWallet(path, wallet.id);
  const treasury = computeTreasury({
    symbols: baselineNames,
    ledger,
    fills,
    balances: {
      usdcRaw: BigInt(balances.usdc.raw),
      tokens: balances.tokens.map((token) => ({ symbol: token.symbol, raw: BigInt(token.raw), shares: token.shares })),
    },
    publishedAt: (symbol, iso) => (marketRowAtOrBefore(path, symbol, iso) ?? marketRowAfter(path, symbol, iso))?.published ?? null,
    publishedNow,
    symbolByToken,
  });

  const positions = computePositions({
    fills,
    ledger,
    balances: balances.tokens.map((token) => ({ symbol: token.symbol, raw: BigInt(token.raw), shares: token.shares })),
    symbolByToken,
    publishedAt: (symbol, iso) => (marketRowAtOrBefore(path, symbol, iso) ?? marketRowAfter(path, symbol, iso))?.published ?? null,
    publishedNow,
  });

  const reports = agent === "research" ? researchReportsForWallet(path, wallet.address, 100) : [];
  return jsonOk({
    ...treasuryWire({
      agent,
      address: wallet.address,
      network: wallet.network,
      baselineNames,
      treasury,
      ledger,
      fills,
      symbolByToken,
      depositNote,
      positions,
      tokens: context.network.tokens.map((token) => ({ symbol: token.symbol, address: token.address })),
      maxTradeUsd: config.maxTradeUsd,
    }),
    decisions: decisionsForWallet(path, wallet.address, 100),
    reports: Object.fromEntries(reports.map(({ report }) => [String(report.decisionId), report])),
  });
}
