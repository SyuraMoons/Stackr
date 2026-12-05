import { cdpName, getOrCreateAgentAccount } from "@/lib/cdp";
import { countryFor } from "@/lib/country";
import { agentWalletFor, hasStickyRefusal, insertAgentWallet, insertEligibility, walletsForOwner } from "@/lib/db";
import { checkEligibility, refusalSticks, type EligibilityInput } from "@/lib/eligibility";
import { isResponse, jsonError, jsonOk, parseAgent, routeContext } from "@/lib/walletRoute";
import type { AgentWalletRow } from "@/lib/types";

export const dynamic = "force-dynamic";

function publicWallet(wallet: AgentWalletRow) {
  return { agent: wallet.agent, address: wallet.address, network: wallet.network };
}

/** The signed-in owner's agent wallets on the current network, with their deposit addresses. */
export async function GET(request: Request) {
  const context = await routeContext(request, false);
  if (isResponse(context)) return context;
  const wallets = walletsForOwner(context.databasePath, context.owner).filter(
    (wallet) => wallet.network === context.network.id,
  );
  return jsonOk({ network: context.network.id, wallets: wallets.map(publicWallet) });
}

/**
 * Creates the agent wallet for one agent. A US person gets none, and the check is stored either way.
 * Calling it again returns the same wallet.
 */
export async function POST(request: Request) {
  const context = await routeContext(request, true);
  if (isResponse(context)) return context;

  let body: { agent?: unknown; notUsPerson?: unknown };
  try {
    body = await request.json();
  } catch {
    return jsonError(400, "Body must be JSON.");
  }
  const agent = parseAgent(body.agent);
  if (!agent) return jsonError(400, "agent must be gap or research.");

  // A wallet that exists is never taken away or hidden, so its owner can always withdraw.
  const existing = agentWalletFor(context.databasePath, context.owner, agent, context.network.id);
  if (existing) return jsonOk(publicWallet(existing));

  const input: EligibilityInput = {
    attestedNotUs: body.notUsPerson === true,
    country: await countryFor(request.headers),
    priorRefusal: hasStickyRefusal(context.databasePath, context.owner),
    production: process.env.NODE_ENV === "production",
  };
  const verdict = checkEligibility(input);
  insertEligibility(context.databasePath, {
    owner: context.owner,
    attestedNotUs: input.attestedNotUs,
    country: input.country,
    allowed: verdict.allowed,
    sticky: refusalSticks(input, verdict),
    reason: verdict.allowed ? null : verdict.reason,
  });
  if (!verdict.allowed) return jsonError(403, verdict.reason);

  try {
    const name = cdpName(context.owner, agent, context.network.id);
    const address = await getOrCreateAgentAccount(name);
    const wallet = insertAgentWallet(context.databasePath, {
      owner: context.owner,
      agent,
      address,
      cdpName: name,
      network: context.network.id,
    });
    return jsonOk(publicWallet(wallet), 201);
  } catch (error) {
    console.error("create agent wallet failed", error);
    return jsonError(502, "The wallet service could not create the wallet. Try again.");
  }
}
