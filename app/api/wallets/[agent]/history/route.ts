import {
  decisionsPageForWallet,
  decisionTimesForWallet,
  pauseEventsForWallet,
  researchReportFor,
} from "@/lib/db";
import { buildSessions } from "@/lib/sessions";
import type { ResearchRow } from "@/lib/types";
import { isResponse, jsonError, jsonOk, parseAgent, routeContext, walletOr404 } from "@/lib/walletRoute";

export const dynamic = "force-dynamic";

/** Decisions per page. Small enough that one page fits the history box with a little scrolling. */
const PAGE_SIZE = 25;

type Params = { params: Promise<{ agent: string }> };

/**
 * One page of the signed-in owner's agent history, newest first. Each row carries its session number:
 * a session ends when the owner pauses the agent, and the next one starts when they resume it.
 */
export async function GET(request: Request, { params }: Params) {
  const context = await routeContext(request, false);
  if (isResponse(context)) return context;
  const agent = parseAgent((await params).agent);
  if (!agent) return jsonError(400, "agent must be gap or research.");
  const wallet = walletOr404(context, agent);
  if (isResponse(wallet)) return wallet;

  const requested = Number.parseInt(new URL(request.url).searchParams.get("page") ?? "1", 10);
  const path = context.databasePath;
  const times = decisionTimesForWallet(path, wallet.address);
  const total = times.length;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Number.isFinite(requested) ? Math.min(Math.max(requested, 1), pages) : 1;

  const { sessions, sessionOf } = buildSessions(times, pauseEventsForWallet(path, wallet.id), wallet.pausedAt !== null);
  const rows = decisionsPageForWallet(path, wallet.address, PAGE_SIZE, (page - 1) * PAGE_SIZE).map((row) => ({
    ...row,
    session: sessionOf(row.recordedAt),
  }));

  const reports: Record<string, ResearchRow> = {};
  if (agent === "research") {
    for (const row of rows) {
      const report = researchReportFor(path, row.id);
      if (report) reports[String(row.id)] = report;
    }
  }

  return jsonOk({ network: wallet.network, page, pages, total, pageSize: PAGE_SIZE, sessions, rows, reports });
}
