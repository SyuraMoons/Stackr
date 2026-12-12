import { getAddress, type Address, type Hex } from "viem";
import type { Config } from "./config";
import { insertDecision, insertFill, settleDecision } from "./db";
import { capInToken, type GuardContext, type GuardTx } from "./guard";
import { guardContextFor } from "./guardContext";
import { rowFor, type MarketSnapshot } from "./market";
import type { NetworkInfo, WalletToken } from "./network";
import { executeSwap, SwapRefusal, type SwapClient } from "./swap";
import type { AgentWalletRow } from "./types";

/**
 * Selling a stock so an owner can withdraw USDC. One call sells one swap's worth, never more than the
 * guard's per-trade cap, so a bigger position is sold by calling again until nothing is left.
 * It goes through `executeSwap` and the signing guard like every other trade, and writes the same
 * decision and fill rows, so positions and history show the sale.
 */

/** A sale is refused when the pool pays more than this far below the published value. */
export const CASH_OUT_MAX_DISCOUNT_BPS = 300;

export type CashOutDeps = {
  config: Config;
  info: NetworkInfo;
  client: SwapClient;
  /** Signs one transaction from the agent wallet, after the guard judges it. Throws `SwapRefusal` on a refusal. */
  send: (tx: GuardTx, context: GuardContext) => Promise<Hex>;
};

export type CashOutResult =
  | { status: "sold"; hash: Hex; tokenAmount: bigint; usdcAmount: bigint; remaining: bigint }
  | { status: "refused"; reason: string }
  | { status: "reverted"; hash: Hex }
  | { status: "unconfirmed"; hash: Hex };

/** How far below the published value the pool is, in bps. Positive means the pool pays less. Null with no reference. */
export function discountBps(pool: number, published: number | null): number | null {
  if (published === null || !Number.isFinite(published) || published <= 0) return null;
  return Math.round(((published - pool) / published) * 10_000);
}

/** Tokens for the next swap: what is held, or the most the guard lets one swap move. Null when the cap cannot be sized. */
export function nextChunk(held: bigint, tokenAddress: Address, guard: GuardContext): bigint | null {
  const cap = capInToken(tokenAddress, guard);
  if (cap === null || cap <= 0n) return null;
  return held < cap ? held : cap;
}

/** How many swaps selling `valueUsd` takes at `maxTradeUsd` per swap. */
export function swapsFor(valueUsd: number, maxTradeUsd: number): number {
  if (!(valueUsd > 0) || !(maxTradeUsd > 0)) return 0;
  return Math.ceil(valueUsd / maxTradeUsd);
}

export async function sellOnce(args: {
  wallet: AgentWalletRow;
  token: WalletToken;
  snapshot: MarketSnapshot;
  /** The stock token balance, in base units, read just now. */
  held: bigint;
  deps: CashOutDeps;
}): Promise<CashOutResult> {
  const { wallet, token, snapshot, held, deps } = args;
  const { config, info } = deps;
  const refuse = (reason: string): CashOutResult => ({ status: "refused", reason });

  if (held <= 0n) return refuse(`The wallet holds no ${token.symbol}.`);
  const pool = snapshot.pool;
  if (pool === null || snapshot.poolAddress === null) {
    return refuse(`No pool price for ${token.symbol}, so nothing was sold. Withdraw it as tokens, or try later.`);
  }
  // Only a fresh published value is a fair reference. A closed market's last value says little about the pool.
  const discount = snapshot.fresh ? discountBps(pool, snapshot.published) : null;
  if (discount !== null && discount > CASH_OUT_MAX_DISCOUNT_BPS) {
    return refuse(
      `The ${token.symbol} pool pays ${(discount / 100).toFixed(1)}% less than the published value right now. Nothing was sold. Withdraw it as tokens, or try later.`,
    );
  }

  const address = getAddress(wallet.address);
  const nowSeconds = Math.floor(Date.now() / 1000);
  const guard = guardContextFor({
    info,
    config,
    owner: wallet.owner,
    agentWallet: wallet.address,
    prices: { [token.symbol]: pool },
    pools: { [token.symbol]: snapshot.poolAddress },
    nowSeconds,
  });
  const amountIn = nextChunk(held, token.address, guard);
  if (amountIn === null) return refuse(`Cannot size a sale of ${token.symbol}.`);

  const reference = discount === null ? " (no fresh published value to compare with)" : "";
  const reason = `Owner withdrew in USDC: sold ${token.symbol} at the pool price${reference}`;
  const id = insertDecision(
    config.databasePath,
    rowFor(snapshot, { kind: "sell", gapBps: discount === null ? null : -discount, reason }, new Date().toISOString(), {
      owner: wallet.owner,
      agentWallet: wallet.address,
    }),
  );
  const settle = (txHash: string | null, text: string, kind?: "refuse") =>
    settleDecision(config.databasePath, id, { txHash, reason: text, kind });

  try {
    const result = await executeSwap(
      { client: deps.client, send: (tx) => deps.send(tx, guard) },
      {
        side: "sell",
        amountIn,
        token,
        usdc: info.usdc,
        router: info.router,
        pool: snapshot.poolAddress,
        wallet: address,
        priceUsdc: pool,
        gapBps: 0,
        maxSlippageBps: config.maxSlippageBps,
        pausedFeatures: snapshot.pausedFeatures,
        dataSuffix: guard.dataSuffix ?? null,
        nowSeconds,
        guard,
      },
    );
    if (result.status === "filled") {
      settle(result.hash, `${reason}. Filled.`);
      insertFill(config.databasePath, {
        walletId: wallet.id,
        decisionId: id,
        side: "sell",
        symbol: snapshot.symbol,
        tokenAddress: token.address,
        usdcAmount: result.usdcAmount,
        tokenAmount: result.tokenAmount,
        gasCostWei: result.gasCostWei,
        txHash: result.hash,
        recordedAt: new Date().toISOString(),
      });
      return { status: "sold", hash: result.hash, tokenAmount: result.tokenAmount, usdcAmount: result.usdcAmount, remaining: held - result.tokenAmount };
    }
    if (result.status === "reverted") {
      settle(result.hash, `The sale reverted onchain. No fill. ${reason}`, "refuse");
      return { status: "reverted", hash: result.hash };
    }
    settle(result.hash, "Sent, but not confirmed within 60 seconds. Check the hash. No fill recorded.");
    return { status: "unconfirmed", hash: result.hash };
  } catch (error) {
    if (error instanceof SwapRefusal) {
      settle(null, `${error.message} (${reason})`, "refuse");
      return refuse(error.message);
    }
    settle(null, `The sale failed. Nothing was recorded as filled.`, "refuse");
    throw error;
  }
}
