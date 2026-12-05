import "./env";
import { loadConfig, type Config } from "../lib/config";
import { insertDecision, walletsForNetwork } from "../lib/db";
import { errorText, evaluate, readMarket, rowFor } from "../lib/market";
import { realResearchDeps } from "../lib/research/deps";
import { memoizedReports } from "../lib/research/report";
import { runResearch } from "../lib/research/runResearch";
import { runAgent, type RunReport } from "../lib/runAgent";
import { realRunDeps } from "../lib/runDeps";
import type { AgentWalletRow } from "../lib/types";

let warnedBuilderCode = false;

/**
 * One tick. Prices are read once and shared. First the market rows (no wallet, no swap), then each
 * funded gap-agent wallet is run on those same prices. Returns the number of market rows written.
 */
export async function tick(): Promise<number> {
  const config = loadConfig();
  const recordedAt = new Date().toISOString();
  const market = await readMarket(config);

  let wrote = 0;
  let cleared = 0;
  for (const snapshot of market) {
    const evaluation = evaluate(snapshot);
    insertDecision(config.databasePath, rowFor(snapshot, evaluation, recordedAt));
    if (evaluation.kind === "buy" || evaluation.kind === "sell") cleared += 1;
    wrote += 1;
    console.log(`${snapshot.symbol} ${evaluation.kind}: ${evaluation.reason}`);
  }
  console.log(`gaps that clear a round trip: ${cleared} of ${wrote}`);

  await runWallets(config, market);
  return wrote;
}

async function runWallets(config: Config, market: Awaited<ReturnType<typeof readMarket>>): Promise<void> {
  const gapWallets = walletsForNetwork(config.databasePath, config.network, "gap");
  const researchWallets = walletsForNetwork(config.databasePath, config.network, "research");
  if (gapWallets.length + researchWallets.length === 0) return;

  if (!config.builderCodeSuffix && !warnedBuilderCode) {
    warnedBuilderCode = true;
    console.warn("BUILDER_CODE_SUFFIX is not set, so swaps go out without a Builder Code.");
  }

  const gapDeps = realRunDeps(config);
  await each(gapWallets, (wallet) => runAgent(wallet, market, gapDeps));

  // One scored report per name per tick, shared by every research wallet.
  const researchDeps = researchWallets.length > 0 ? realResearchDeps(config, memoizedReports(config)) : null;
  if (researchDeps) await each(researchWallets, (wallet) => runResearch(wallet, market, researchDeps));
}

async function each(wallets: AgentWalletRow[], run: (wallet: AgentWalletRow) => Promise<RunReport>): Promise<void> {
  for (const wallet of wallets) {
    try {
      const report = await run(wallet);
      if (report.status === "done") {
        const trades = report.outcomes.filter((outcome) => outcome.txHash !== null).length;
        console.log(`${wallet.agent} wallet ${wallet.address}: ${report.outcomes.length} decisions, ${trades} sent`);
      } else {
        console.log(`${wallet.agent} wallet ${wallet.address}: ${report.status}`);
      }
    } catch (error) {
      // One wallet failing must not stop the others.
      console.error(`${wallet.agent} wallet ${wallet.address} failed: ${errorText(error)}`);
    }
  }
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
