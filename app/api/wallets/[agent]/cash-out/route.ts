import { getAddress } from "viem";
import { publicClientFor, readBalances } from "@/lib/balances";
import { GuardRefusal, sendGuarded } from "@/lib/cdp";
import { sellOnce } from "@/lib/cashOut";
import { loadConfig } from "@/lib/config";
import { tryLockWallet, unlockWallet } from "@/lib/db";
import { readSymbol } from "@/lib/market";
import { MIN_GAS_WEI } from "@/lib/runAgent";
import { SwapRefusal } from "@/lib/swap";
import { randomUUID } from "node:crypto";
import { isResponse, jsonError, jsonOk, parseAgent, routeContext, walletOr404 } from "@/lib/walletRoute";

export const dynamic = "force-dynamic";
/** One swap, plus an approval the first time, each waiting on a receipt. */
export const maxDuration = 120;

type Params = { params: Promise<{ agent: string }> };

const LOCK_TTL_MS = 2 * 60 * 1000;

/**
 * Sells one swap's worth of one stock in the signed-in owner's agent wallet, so it can be withdrawn as USDC.
 * The agent must be stopped. The caller repeats until `remaining` is "0". Nothing here sends money out:
 * the USDC stays in the agent wallet until the withdraw route sends it to the owner.
 */
export async function POST(request: Request, { params }: Params) {
  const context = await routeContext(request, true);
  if (isResponse(context)) return context;
  const agent = parseAgent((await params).agent);
  if (!agent) return jsonError(400, "agent must be gap or research.");
  const wallet = walletOr404(context, agent);
  if (isResponse(wallet)) return wallet;
  if (!wallet.pausedAt) return jsonError(409, "Stop the agent first, then sell.");

  let body: { symbol?: unknown };
  try {
    body = await request.json();
  } catch {
    return jsonError(400, "Body must be JSON.");
  }
  const info = context.network;
  const token = typeof body.symbol === "string" ? info.tokens.find((candidate) => candidate.symbol === body.symbol) : undefined;
  if (!token) return jsonError(400, "Unknown stock.");

  const holder = `cashout-${randomUUID()}`;
  if (!tryLockWallet(context.databasePath, wallet.id, holder, LOCK_TTL_MS)) {
    return jsonError(409, "This wallet is busy with a trade or another withdrawal. Try again in a moment.");
  }
  try {
    const config = loadConfig();
    const address = getAddress(wallet.address);
    const client = publicClientFor(info);
    const balances = await readBalances(info, address, client);
    if (BigInt(balances.eth.raw) < MIN_GAS_WEI) {
      return jsonError(
        400,
        `This agent wallet has too little ETH to pay gas. Send about 0.0001 ETH on Base to ${address}, then try again. Nothing was sold.`,
      );
    }
    const held = BigInt(balances.tokens.find((candidate) => candidate.symbol === token.symbol)?.raw ?? "0");

    const snapshot = await readSymbol(config, token.symbol, Date.now());
    // Base Sepolia only: the mock router fills at the price it was last given.
    if (config.network === "base-sepolia") {
      const { syncMockPrices } = await import("@/lib/testnet");
      await syncMockPrices(config, [snapshot]).catch((error: unknown) => console.error("testnet price push failed", error));
    }

    const result = await sellOnce({
      wallet,
      token,
      snapshot,
      held,
      deps: {
        config,
        info,
        client,
        send: async (tx, guard) => {
          try {
            return await sendGuarded(wallet.cdpName, info.id, tx, guard);
          } catch (error) {
            if (error instanceof GuardRefusal) throw new SwapRefusal(`Guard refused: ${error.message}`);
            throw error;
          }
        },
      },
    });

    if (result.status === "refused") return jsonError(400, result.reason);
    if (result.status === "reverted") return jsonError(502, `The sale reverted onchain, so nothing was sold. Transaction ${result.hash}.`);
    if (result.status === "unconfirmed") return jsonError(502, `The sale was sent but has not confirmed. Check transaction ${result.hash}.`);
    return jsonOk({
      txHash: result.hash,
      symbol: token.symbol,
      soldTokens: result.tokenAmount.toString(),
      usdc: result.usdcAmount.toString(),
      remaining: result.remaining.toString(),
    });
  } catch (error) {
    if (error instanceof Error && /insufficient balance/i.test(error.message)) {
      return jsonError(400, "This agent wallet has too little ETH to pay gas. Nothing was sold.");
    }
    console.error("cash-out failed", error);
    return jsonError(502, "The sale could not be sent. Nothing was recorded as filled.");
  } finally {
    unlockWallet(context.databasePath, wallet.id, holder);
  }
}
