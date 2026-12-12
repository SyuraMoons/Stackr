import { countDecisionsForWallets, decisionsPageForWallets, walletsForOwner } from "@/lib/db";
import { isResponse, jsonOk, routeContext } from "@/lib/walletRoute";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 20;

/**
 * One page of the signed-in owner's decisions across both agents on this network, newest first.
 * The owner comes from the signed session only.
 */
export async function GET(request: Request) {
  const context = await routeContext(request, false);
  if (isResponse(context)) return context;
  const path = context.databasePath;
  const wallets = walletsForOwner(path, context.owner).filter((wallet) => wallet.network === context.network.id);
  const agentOf = Object.fromEntries(wallets.map((wallet) => [wallet.address.toLowerCase(), wallet.agent]));
  const addresses = wallets.map((wallet) => wallet.address);

  const total = countDecisionsForWallets(path, addresses);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const requested = Number.parseInt(new URL(request.url).searchParams.get("page") ?? "1", 10);
  const page = Number.isFinite(requested) ? Math.min(Math.max(requested, 1), pages) : 1;
  const rows = decisionsPageForWallets(path, addresses, PAGE_SIZE, (page - 1) * PAGE_SIZE).map((row) => ({
    ...row,
    agent: agentOf[(row.agentWallet ?? "").toLowerCase()] ?? null,
  }));

  return jsonOk({ network: context.network.id, page, pages, total, pageSize: PAGE_SIZE, rows });
}
