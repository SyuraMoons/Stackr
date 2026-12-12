import { isWalletLocked, setWalletPaused } from "@/lib/db";
import { isResponse, jsonError, jsonOk, parseAgent, routeContext, walletOr404 } from "@/lib/walletRoute";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ agent: string }> };

/**
 * Pauses or resumes the signed-in owner's agent. Pausing stops trading only: deposits, balances and
 * withdrawals keep working. The flag is written at once, without waiting on the wallet lock, and every
 * signing reads it again, so a run already going stops before its next trade.
 */
export async function POST(request: Request, { params }: Params) {
  const context = await routeContext(request, true);
  if (isResponse(context)) return context;
  const agent = parseAgent((await params).agent);
  if (!agent) return jsonError(400, "agent must be gap or research.");
  const wallet = walletOr404(context, agent);
  if (isResponse(wallet)) return wallet;

  let body: { paused?: unknown };
  try {
    body = await request.json();
  } catch {
    return jsonError(400, "Body must be JSON.");
  }
  if (typeof body.paused !== "boolean") return jsonError(400, "paused must be true or false.");

  setWalletPaused(context.databasePath, wallet.id, body.paused);
  const running = body.paused && isWalletLocked(context.databasePath, wallet.id);
  return jsonOk({
    paused: body.paused,
    message: body.paused
      ? running
        ? "Paused. A run or withdrawal is in progress: a run stops before its next trade, a withdrawal finishes, and a trade already sent cannot be recalled."
        : "Paused. The agent will not trade until you resume it."
      : "Resumed. The agent trades again from the next run.",
  });
}
