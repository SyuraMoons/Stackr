import { getAddress, parseUnits } from "viem";
import { insertDecision, insertResearchReport, setThesis, takeLlmCall } from "../db";
import { errorText, rowFor, type MarketSnapshot } from "../market";
import { USDC_DECIMALS } from "../network";
import {
  executeDecision,
  isUnfunded,
  priceMaps,
  withWalletLock,
  type RunDeps,
  type RunOutcome,
  type RunReport,
} from "../runAgent";
import type { AgentWalletRow } from "../types";
import { decideResearch } from "./decide";
import type { ResearchReportData } from "./score";

export type ThesisInput = {
  symbol: string;
  decision: string;
  reason: string;
  ids: number;
  fcs: number;
  tcs: number;
  ss: number | null;
  gates: { label: string; passed: boolean; detail: string }[];
};

export type ResearchDeps = RunDeps & {
  /** The scored report for one name. Throws when the data behind it cannot be had. */
  report: (symbol: string) => Promise<ResearchReportData>;
  /** Writes a note for a reader after the decision is final. Null when no model is configured. */
  thesis: ((input: ThesisInput) => Promise<string>) | null;
};

/**
 * One pass of the research agent over one wallet. Same order of events as the gap agent: the
 * decision and its scores are written first, then the swap, then the decision is settled. A model
 * only ever sees a decision that is already final, and only writes a note under it.
 */
export async function runResearch(wallet: AgentWalletRow, market: MarketSnapshot[], deps: ResearchDeps): Promise<RunReport> {
  const { config, info } = deps;
  return withWalletLock(config.databasePath, wallet, async (): Promise<RunReport> => {
    const address = getAddress(wallet.address);
    let balances = await deps.balances(address);
    if (isUnfunded(balances)) return { status: "unfunded" };

    const capUsdc = parseUnits(String(config.maxTradeUsd), USDC_DECIMALS);
    const { prices, pools } = priceMaps(market);
    const outcomes: RunOutcome[] = [];
    const who = { owner: wallet.owner, agentWallet: wallet.address };

    for (const snapshot of market.filter((entry) => config.researchSymbols.includes(entry.symbol))) {
      const token = info.tokens.find((candidate) => candidate.symbol === snapshot.symbol);
      const held = balances.tokens.find((candidate) => candidate.symbol === snapshot.symbol);
      const recordedAt = new Date().toISOString();
      const gapBps =
        snapshot.published !== null && snapshot.pool !== null && snapshot.published > 0
          ? Math.round(((snapshot.pool - snapshot.published) / snapshot.published) * 10_000)
          : null;

      const record = (kind: RunOutcome["kind"], reason: string): RunOutcome => {
        const id = insertDecision(config.databasePath, rowFor(snapshot, { kind, gapBps, reason }, recordedAt, who));
        const outcome: RunOutcome = { id, symbol: snapshot.symbol, kind, reason, txHash: null };
        outcomes.push(outcome);
        return outcome;
      };

      if (!token || !held) {
        record("wait", `${snapshot.symbol} is not tradable on this network.`);
        continue;
      }

      let report: ResearchReportData;
      try {
        report = await deps.report(snapshot.symbol);
      } catch (error) {
        // No data is a wait with the reason on it, never a trade on a guess.
        record("wait", `Research data unavailable: ${errorText(error)}. No new buy.`);
        continue;
      }

      const decision = decideResearch(report, {
        published: snapshot.published,
        pool: snapshot.pool,
        feedFresh: snapshot.fresh,
        staleReason: snapshot.staleReason,
        pausedFeatures: snapshot.pausedFeatures,
        holdings: {
          usdcRaw: BigInt(balances.usdc.raw),
          tokenRaw: BigInt(held.raw),
          tokenDecimals: token.decimals,
          capUsdc,
        },
      });

      // The decision and its scores are on record before anything is sent.
      const outcome = record(decision.final, decision.reason);
      insertResearchReport(config.databasePath, {
        decisionId: outcome.id,
        fcs: report.fcs,
        tcs: report.tcs,
        ss: report.ss,
        ids: report.ids,
        coverage: report.coverage,
        gates: report.gates,
        proposed: decision.proposed,
        filingIds: report.filingIds,
        inputs: report.inputs,
      });

      if (decision.final !== "wait" && decision.amountIn !== null) {
        await executeDecision({
          wallet,
          outcome,
          snapshot,
          token,
          plan: { side: decision.final, amountIn: decision.amountIn, reason: decision.reason, gapBps: 0 },
          balances,
          prices,
          pools,
          deps,
        });
        if (outcome.txHash !== null) balances = await deps.balances(address);
      }

      // A note is worth a model call only when the scores asked for a trade. Routine waits stay as the reason.
      // Each wallet has a daily allowance of notes, inside a ceiling for all wallets. Past either, the decision stands without one.
      if (
        deps.thesis &&
        decision.proposed !== "wait" &&
        takeLlmCall(config.databasePath, [
          { scope: `wallet:${wallet.id}`, limit: config.llmDailyPerWallet },
          { scope: "all", limit: config.llmDailyTotal },
        ])
      ) {
        try {
          const note = await deps.thesis({
            symbol: snapshot.symbol,
            decision: outcome.kind,
            reason: outcome.reason,
            ids: report.ids,
            fcs: report.fcs,
            tcs: report.tcs,
            ss: report.ss,
            gates: report.gates.map(({ label, passed, detail }) => ({ label, passed, detail })),
          });
          setThesis(config.databasePath, outcome.id, note);
        } catch {
          // The note is optional. The decision stands without it.
        }
      }
    }
    return { status: "done", outcomes };
  });
}
