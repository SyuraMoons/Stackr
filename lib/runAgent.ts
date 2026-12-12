import { randomUUID } from "node:crypto";
import { getAddress, parseUnits, type Address, type Hex } from "viem";
import type { WalletBalances } from "./balances";
import type { Config } from "./config";
import { fillsForWallet, insertDecision, insertFill, settleDecision, tryLockWallet, unlockWallet } from "./db";
import type { GuardContext, GuardTx } from "./guard";
import { guardContextFor } from "./guardContext";
import { errorText, evaluate, rowFor, type MarketSnapshot } from "./market";
import { USDC_DECIMALS, type NetworkInfo, type WalletToken } from "./network";
import { executeSwap, SwapRefusal, type SwapClient } from "./swap";
import type { AgentWalletRow } from "./types";

/** A wallet needs at least this much ETH before the agent will try a trade. */
export const MIN_GAS_WEI = 50_000_000_000_000n;
/** A lock older than this belongs to a crashed run and can be taken over. */
const LOCK_TTL_MS = 5 * 60 * 1000;

export type RunDeps = {
  config: Config;
  info: NetworkInfo;
  client: SwapClient;
  balances: (wallet: Address) => Promise<WalletBalances>;
  /** Signs one transaction from this wallet, after the guard judges it. Must throw `SwapRefusal` on a guard refusal. */
  send: (wallet: AgentWalletRow, tx: GuardTx, context: GuardContext) => Promise<Hex>;
};

export type RunOutcome = {
  id: number;
  symbol: string;
  kind: "buy" | "sell" | "refuse" | "wait";
  reason: string;
  txHash: string | null;
};

export type RunReport =
  /** Another run (the worker or a Run click) holds this wallet. Nothing was done. */
  | { status: "busy" }
  /** The wallet holds no USDC and no stock tokens. Nothing was written. */
  | { status: "unfunded" }
  | { status: "done"; outcomes: RunOutcome[] };

/** Runs `work` while holding the wallet's lock, or returns `busy` when another run holds it. */
export async function withWalletLock<T>(
  databasePath: string,
  wallet: AgentWalletRow,
  work: () => Promise<T>,
): Promise<T | { status: "busy" }> {
  const holder = `${process.pid}-${randomUUID()}`;
  if (!tryLockWallet(databasePath, wallet.id, holder, LOCK_TTL_MS)) return { status: "busy" };
  try {
    return await work();
  } finally {
    unlockWallet(databasePath, wallet.id, holder);
  }
}

/** True when the wallet holds no USDC and no stock tokens. */
export function isUnfunded(balances: WalletBalances): boolean {
  return BigInt(balances.usdc.raw) === 0n && balances.tokens.every((token) => BigInt(token.raw) === 0n);
}

/** One swap to attempt for a decision that is already on record. */
export type TradePlan = {
  side: "buy" | "sell";
  /** Input asset base units: USDC for a buy, the stock token for a sell. */
  amountIn: bigint;
  /** The decision's reason, kept in whatever the swap's outcome says. */
  reason: string;
  /** The gap the decision saw, only used to size slippage. Zero falls back to the configured maximum. */
  gapBps: number;
};

/**
 * Sends the swap for a decision that was written first, then settles that decision with the hash or
 * the reason, and records a fill only from a confirmed receipt. Both agents go through here, so both
 * get the same gas check, the same guard, and the same order of events. Updates `outcome` in place.
 */
export async function executeDecision(args: {
  wallet: AgentWalletRow;
  outcome: RunOutcome;
  snapshot: MarketSnapshot;
  token: WalletToken;
  plan: TradePlan;
  balances: WalletBalances;
  prices: Record<string, number | null>;
  pools: Record<string, Address | null>;
  deps: RunDeps;
}): Promise<void> {
  const { wallet, outcome, snapshot, token, plan, balances, prices, pools, deps } = args;
  const { config, info } = deps;
  const id = outcome.id;

  const settle = (txHash: string | null, reason: string, kind?: RunOutcome["kind"]) => {
    settleDecision(config.databasePath, id, { txHash, reason, kind });
    outcome.txHash = txHash;
    outcome.reason = reason;
    if (kind) outcome.kind = kind;
  };

  const priceUsdc = snapshot.pool;
  if (priceUsdc === null) {
    settle(null, `No pool price, so nothing was sent. ${plan.reason}`, "refuse");
    return;
  }
  if (BigInt(balances.eth.raw) < MIN_GAS_WEI) {
    settle(null, `No ETH in the wallet for gas. ${plan.reason}`, "refuse");
    return;
  }

  const address = getAddress(wallet.address);
  const nowSeconds = Math.floor(Date.now() / 1000);
  const guard = guardContextFor({ info, config, owner: wallet.owner, agentWallet: wallet.address, prices, pools, nowSeconds });
  try {
    const result = await executeSwap(
      { client: deps.client, send: (tx) => deps.send(wallet, tx, guard) },
      {
        side: plan.side,
        amountIn: plan.amountIn,
        token,
        usdc: info.usdc,
        router: info.router,
        pool: snapshot.poolAddress,
        wallet: address,
        priceUsdc,
        gapBps: plan.gapBps,
        maxSlippageBps: config.maxSlippageBps,
        pausedFeatures: snapshot.pausedFeatures,
        dataSuffix: guard.dataSuffix ?? null,
        nowSeconds,
        guard,
      },
    );
    if (result.status === "filled") {
      settle(result.hash, `${plan.reason}. Filled.`);
      insertFill(config.databasePath, {
        walletId: wallet.id,
        decisionId: id,
        side: plan.side,
        symbol: snapshot.symbol,
        tokenAddress: token.address,
        usdcAmount: result.usdcAmount,
        tokenAmount: result.tokenAmount,
        gasCostWei: result.gasCostWei,
        txHash: result.hash,
        recordedAt: new Date().toISOString(),
      });
    } else if (result.status === "reverted") {
      settle(result.hash, `The swap reverted onchain. No fill. ${plan.reason}`, "refuse");
    } else {
      settle(result.hash, "Sent, but not confirmed within 60 seconds. Check the hash. No fill recorded.");
    }
  } catch (error) {
    if (error instanceof SwapRefusal) settle(null, `${error.message} (${plan.reason})`, "refuse");
    else settle(null, `The swap failed: ${errorText(error)}. Nothing was recorded as filled.`, "refuse");
  }
}

/**
 * Net USDC this wallet put into `symbol` through its recorded fills: buys minus sells, never below zero.
 * Over the whole history, so a realized loss stays counted after the tokens are gone and keeps that room closed.
 */
export function costBasis(databasePath: string, walletId: number, symbol: string): bigint {
  let net = 0n;
  for (const fill of fillsForWallet(databasePath, walletId)) {
    if (fill.symbol !== symbol) continue;
    net += fill.side === "buy" ? fill.usdcAmount : -fill.usdcAmount;
  }
  return net > 0n ? net : 0n;
}

/** The pool price and pool address of each watched symbol, as the guard wants them. */
export function priceMaps(market: MarketSnapshot[]) {
  return {
    prices: Object.fromEntries(market.map((snapshot) => [snapshot.symbol, snapshot.pool])) as Record<string, number | null>,
    pools: Object.fromEntries(market.map((snapshot) => [snapshot.symbol, snapshot.poolAddress])) as Record<string, Address | null>,
  };
}

/**
 * One pass of the gap agent over one wallet. The worker and the Run route both call this, so they
 * share the same lock, the same rule, and the same order of events:
 * write the decision, then swap, then settle the decision with the hash or the reason. A fill is
 * recorded only from a confirmed receipt.
 */
export async function runAgent(wallet: AgentWalletRow, market: MarketSnapshot[], deps: RunDeps): Promise<RunReport> {
  const { config, info } = deps;
  return withWalletLock(config.databasePath, wallet, async (): Promise<RunReport> => {
    const address = getAddress(wallet.address);
    let balances = await deps.balances(address);
    if (isUnfunded(balances)) return { status: "unfunded" };

    const capUsdc = parseUnits(String(config.maxTradeUsd), USDC_DECIMALS);
    const maxPositionUsdc = parseUnits(String(config.maxPositionUsd), USDC_DECIMALS);
    const { prices, pools } = priceMaps(market);
    const outcomes: RunOutcome[] = [];

    for (const snapshot of market) {
      const token = info.tokens.find((candidate) => candidate.symbol === snapshot.symbol);
      const held = balances.tokens.find((candidate) => candidate.symbol === snapshot.symbol);
      const recordedAt = new Date().toISOString();
      const who = { owner: wallet.owner, agentWallet: wallet.address };
      const costBasisUsdc = costBasis(config.databasePath, wallet.id, snapshot.symbol);

      const evaluation =
        token && held
          ? evaluate(snapshot, {
              usdcRaw: BigInt(balances.usdc.raw),
              tokenRaw: BigInt(held.raw),
              tokenDecimals: token.decimals,
              capUsdc,
              maxPositionUsdc,
              costBasisUsdc,
            })
          : { ...evaluate(snapshot), kind: "refuse" as const, amountIn: null, reason: `${snapshot.symbol} is not tradable on this network.` };

      // The decision is on record before anything is sent.
      const id = insertDecision(config.databasePath, rowFor(snapshot, evaluation, recordedAt, who));
      const outcome: RunOutcome = { id, symbol: snapshot.symbol, kind: evaluation.kind, reason: evaluation.reason, txHash: null };
      outcomes.push(outcome);

      if (evaluation.kind === "refuse" || evaluation.amountIn === null || !token || snapshot.pool === null) continue;

      await executeDecision({
        wallet,
        outcome,
        snapshot,
        token,
        plan: { side: evaluation.kind, amountIn: evaluation.amountIn, reason: evaluation.reason, gapBps: evaluation.gapBps ?? 0 },
        balances,
        prices,
        pools,
        deps,
      });
      // Holdings changed, so the next symbol is sized from fresh balances.
      if (outcome.txHash !== null) balances = await deps.balances(address);
    }
    return { status: "done", outcomes };
  });
}
