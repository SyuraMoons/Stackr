import { NextResponse } from "next/server";
import { getSessionAddress } from "./auth";
import { loadConfig } from "./config";
import { agentWalletFor } from "./db";
import { sameOrigin } from "./origin";
import { networkInfo, type NetworkInfo } from "./network";
import type { AgentId, AgentWalletRow } from "./types";

export const AGENTS: readonly AgentId[] = ["gap", "research"];

export function parseAgent(value: unknown): AgentId | null {
  return typeof value === "string" && (AGENTS as readonly string[]).includes(value) ? (value as AgentId) : null;
}

export function jsonOk(body: unknown, status = 200): Response {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export function jsonError(status: number, error: string): Response {
  return NextResponse.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
}

export type RouteContext = {
  /** Checksummed address from the signed session, never from the request. */
  owner: string;
  network: NetworkInfo;
  databasePath: string;
};

/**
 * Wallet routes take the owner from the signed session only. Writes also need a same-site Origin.
 * Returns a ready response to send when the request must stop here.
 */
export async function routeContext(request: Request, write: boolean): Promise<RouteContext | Response> {
  if (write && !sameOrigin(request)) return jsonError(403, "Request did not come from this site.");
  const owner = await getSessionAddress();
  if (!owner) return jsonError(401, "Sign in first.");
  const config = loadConfig();
  return { owner, network: networkInfo(config), databasePath: config.databasePath };
}

export function isResponse<T>(value: T | Response): value is Response {
  return value instanceof Response;
}

/** The owner's wallet for this agent on the current network, or a 404 response. */
export function walletOr404(context: RouteContext, agent: AgentId): AgentWalletRow | Response {
  const wallet = agentWalletFor(context.databasePath, context.owner, agent, context.network.id);
  return wallet ?? jsonError(404, "No agent wallet yet. Create one first.");
}
