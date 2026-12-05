/**
 * Scores one name and prints the report and the decision. No wallet, no swap, no money.
 *
 *   npm run research:report            # NVDAc
 *   npm run research:report -- TSLAc
 *
 * Needs SEC_USER_AGENT and TIINGO_API_KEY in .env.local. Without OPENROUTER_API_KEY, sentiment is
 * unknown and the report says so. Use it to check the figures against the filing by hand.
 */
import "../worker/env";
import { loadConfig } from "../lib/config";
import { readMarket } from "../lib/market";
import { decideResearch } from "../lib/research/decide";
import { researchReport } from "../lib/research/report";

async function main() {
  const config = loadConfig();
  const symbol = process.argv[2] ?? config.researchSymbols[0];
  const report = await researchReport(symbol, config);

  const market = (await readMarket({ ...config, watchlist: [symbol] }))[0];
  // With no wallet, size the decision as if it held 100 USDC and no position.
  const decision = decideResearch(report, {
    published: market.published,
    pool: market.pool,
    feedFresh: market.fresh,
    pausedFeatures: market.pausedFeatures,
    holdings: { usdcRaw: 100_000_000n, tokenRaw: 0n, tokenDecimals: 8, capUsdc: BigInt(Math.round(config.maxTradeUsd * 1e6)) },
  });

  const row = (label: string, value: unknown) => console.log(`${label.padEnd(34)} ${value}`);
  console.log(`\n${report.symbol} (${report.ticker}), candles through ${report.asOf}\n`);
  console.log("Fundamentals");
  for (const i of report.fundamentals) row(`  ${i.label} (${(i.weight * 100).toFixed(1)}%)`, `${i.value === null ? "unknown" : i.value.toFixed(4)}  ->  ${i.score === null ? "unknown (50)" : i.score.toFixed(1)}`);
  console.log("Technicals");
  for (const i of report.technicals) row(`  ${i.label} (${(i.weight * 100).toFixed(1)}%)`, `${i.value === null ? "unknown" : i.value.toFixed(4)}  ->  ${i.score === null ? "unknown (50)" : i.score.toFixed(1)}`);
  console.log("");
  row("FCS", report.fcs.toFixed(1));
  row("TCS", report.tcs.toFixed(1));
  row("SS", report.ss === null ? "unknown" : report.ss.toFixed(1));
  row("IDS", report.ids.toFixed(1));
  row("Coverage", `${(report.coverage * 100).toFixed(1)}%`);
  console.log("\nGates");
  for (const gate of report.gates) row(`  ${gate.passed ? "PASS" : "FAIL"}  ${gate.label}`, gate.detail);
  for (const note of report.notes) console.log(`note: ${note}`);
  console.log("\nFilings used:", report.filingIds.join(", ") || "none");
  console.log(`\nPublished ${market.published ?? "none"}, pool ${market.pool ?? "none"}`);
  console.log(`Proposed ${decision.proposed}, final ${decision.final}: ${decision.reason}\n`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
