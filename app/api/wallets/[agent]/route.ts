import { readBalances } from "@/lib/balances";
import { isResponse, jsonError, jsonOk, parseAgent, routeContext, walletOr404 } from "@/lib/walletRoute";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ agent: string }> };

/** Deposit address and live balances of one agent wallet: ETH for gas, USDC, and each watched token. */
export async function GET(request: Request, { params }: Params) {
  const context = await routeContext(request, false);
  if (isResponse(context)) return context;
  const agent = parseAgent((await params).agent);
  if (!agent) return jsonError(400, "agent must be gap or research.");

  const wallet = walletOr404(context, agent);
  if (isResponse(wallet)) return wallet;

  try {
    const balances = await readBalances(context.network, wallet.address as `0x${string}`);
    return jsonOk({ agent, address: wallet.address, network: wallet.network, ...balances });
  } catch (error) {
    console.error("read balances failed", error);
    return jsonError(502, "Could not read the balance from the chain. Try again.");
  }
}
