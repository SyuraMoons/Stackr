import { fillToTrade } from "@/lib/chart";
import { fillsForWallet } from "@/lib/db";
import { STOCK_TOKEN_DECIMALS, USDC_DECIMALS } from "@/lib/network";
import { isResponse, jsonError, jsonOk, parseAgent, routeContext, walletOr404 } from "@/lib/walletRoute";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ agent: string }> };

/** The signed-in owner's trades in one stock, for the chart markers. */
export async function GET(request: Request, { params }: Params) {
  const context = await routeContext(request, false);
  if (isResponse(context)) return context;
  const agent = parseAgent((await params).agent);
  if (!agent) return jsonError(400, "agent must be gap or research.");
  const wallet = walletOr404(context, agent);
  if (isResponse(wallet)) return wallet;
  const symbol = new URL(request.url).searchParams.get("symbol") ?? "";
  const trades = fillsForWallet(context.databasePath, wallet.id)
    .filter((fill) => fill.symbol.toLowerCase() === symbol.toLowerCase())
    .map((fill) => fillToTrade(fill, agent, USDC_DECIMALS, STOCK_TOKEN_DECIMALS))
    .filter((trade) => trade !== null)
    .reverse();
  return jsonOk({ agent, trades });
}
