import { loadConfig } from "@/lib/config";
import { stampManualRun } from "@/lib/db";
import { readMarket } from "@/lib/market";
import { realResearchDeps } from "@/lib/research/deps";
import { runResearch } from "@/lib/research/runResearch";
import { runAgent } from "@/lib/runAgent";
import { realRunDeps } from "@/lib/runDeps";
import { isResponse, jsonError, jsonOk, parseAgent, routeContext, walletOr404 } from "@/lib/walletRoute";

export const dynamic = "force-dynamic";
/** A run reads prices and may send an approval and a swap per symbol, each waiting on a receipt. */
export const maxDuration = 300;

type Params = { params: Promise<{ agent: string }> };

/**
 * Runs the signed-in owner's agent once, now. The wallet is the session owner's, never one named in
 * the request. It goes through the same `runAgent` or `runResearch` as the worker, so the lock and the guard are shared.
 */
export async function POST(request: Request, { params }: Params) {
  const context = await routeContext(request, true);
  if (isResponse(context)) return context;
  const agent = parseAgent((await params).agent);
  if (!agent) return jsonError(400, "agent must be gap or research.");
  const wallet = walletOr404(context, agent);
  if (isResponse(wallet)) return wallet;

  if (wallet.pausedAt) return jsonError(409, "This agent is paused. Resume it to run.");

  const config = loadConfig();
  // Every press can read the market and write notes, so one wallet may be run by hand once a minute.
  const waitMs = stampManualRun(config.databasePath, wallet.id, config.runCooldownMs);
  if (waitMs > 0) {
    const seconds = Math.ceil(waitMs / 1000);
    return jsonError(429, `This agent was run a moment ago. Try again in ${seconds}s.`);
  }
  try {
    const market = await readMarket(config);
    // Base Sepolia only: the mock router fills at the mainnet price just read. Mainnet never loads it.
    if (config.network === "base-sepolia") {
      const { syncMockPrices } = await import("@/lib/testnet");
      await syncMockPrices(config, market).catch((error: unknown) => console.error("testnet price push failed", error));
    }
    const report =
      agent === "gap"
        ? await runAgent(wallet, market, realRunDeps(config))
        : await runResearch(wallet, market, realResearchDeps(config));
    if (report.status === "busy") {
      return jsonError(409, "This wallet is already running, or a withdrawal is in progress. Try again in a moment.");
    }
    if (report.status === "unfunded") {
      return jsonError(409, "This wallet holds no USDC yet. Send USDC to its address first.");
    }
    return jsonOk({ outcomes: report.outcomes });
  } catch (error) {
    console.error("run failed", error);
    return jsonError(502, "The run could not finish. Nothing was recorded as filled; check the decision log.");
  }
}
