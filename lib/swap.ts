import {
  encodeAbiParameters,
  encodeFunctionData,
  erc20Abi,
  parseAbi,
  parseEventLogs,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import {
  capInToken,
  CL_SWAP_EXACT_IN,
  microPrice,
  routerAbi,
  swapExactInParams,
  type GuardContext,
  type GuardTx,
} from "./guard";
import type { WalletToken } from "./network";

/**
 * Swap code for one agent wallet: Aerodrome's Metarouter, one exact-input swap through the token's own USDC pool.
 * Nothing here signs. Every transaction goes through the injected `send`, which is `sendGuarded` in
 * production, so the guard judges each approve and swap before a signature is requested.
 */

const authorizedAbi = parseAbi(["function isAuthorized(address account) view returns (bool)"]);

/** Seconds a swap stays valid. The guard refuses anything past 600. */
export const SWAP_DEADLINE_SECONDS = 300;
const RECEIPT_TIMEOUT_MS = 60_000;

/** A swap that was stopped before anything was signed. The message is the reason to log. */
export class SwapRefusal extends Error {}

export type SwapClient = Pick<PublicClient, "readContract" | "call" | "waitForTransactionReceipt">;

export type SwapDeps = {
  client: SwapClient;
  /** Signs and sends one transaction from the agent wallet, after the guard has judged it. */
  send: (tx: GuardTx) => Promise<Hex>;
};

export type SwapInput = {
  side: "buy" | "sell";
  /** USDC base units for a buy, token base units for a sell. */
  amountIn: bigint;
  token: WalletToken;
  usdc: Address;
  router: Address | null;
  /** The token's USDC pool, which the router swaps through. */
  pool: Address | null;
  wallet: Address;
  /** USDC per whole token, from the pool this tick. */
  priceUsdc: number;
  /** The gap the trade is chasing, in bps. Slippage never exceeds it. */
  gapBps: number;
  maxSlippageBps: number;
  /** Features Coinbase has paused for this token. */
  pausedFeatures: string[];
  /** ERC-8021 Builder Code bytes, or null while none is registered. */
  dataSuffix: Hex | null;
  nowSeconds: number;
  /** The same context the guard will use, so the approval size matches its cap. */
  guard: GuardContext;
};

export type SwapResult =
  | { status: "filled"; hash: Hex; usdcAmount: bigint; tokenAmount: bigint; gasCostWei: bigint }
  | { status: "reverted"; hash: Hex }
  | { status: "unconfirmed"; hash: Hex };

/**
 * Slippage allowed on this trade. Never more than the configured limit, and never more than the gap it chases.
 * A gap of zero means the trade chases no gap (the research agent), so it gets the configured limit.
 */
export function slippageFor(gapBps: number, maxSlippageBps: number): number {
  if (gapBps === 0) return maxSlippageBps;
  return Math.max(1, Math.min(maxSlippageBps, Math.floor(Math.abs(gapBps))));
}

/**
 * Whether the token's own policy says this wallet may hold it. True or false when the token answers.
 * Null when it cannot be read: NVDAc, for one, reverts on `isAuthorized(address)`. A null is not a yes,
 * so the caller still simulates the swap, and a policy block shows up as a revert there.
 */
export async function readAuthorized(client: SwapClient, token: Address, wallet: Address): Promise<boolean | null> {
  try {
    return (await client.readContract({
      address: token,
      abi: authorizedAbi,
      functionName: "isAuthorized",
      args: [wallet],
    })) as boolean;
  } catch {
    return null;
  }
}

/** The swap's calldata, with the Builder Code appended when there is one. */
export function buildSwapTx(input: {
  side: "buy" | "sell";
  amountIn: bigint;
  token: WalletToken;
  usdc: Address;
  router: Address;
  pool: Address;
  wallet: Address;
  priceUsdc: number;
  slippageBps: number;
  nowSeconds: number;
  dataSuffix: Hex | null;
}): GuardTx {
  const priceMicro = microPrice(input.priceUsdc);
  if (priceMicro === null) throw new SwapRefusal("No price for this token, so the swap cannot be sized.");
  const unit = 10n ** BigInt(input.token.decimals);
  const buying = input.side === "buy";
  const expectedOut = buying ? (input.amountIn * unit) / priceMicro : (input.amountIn * priceMicro) / unit;
  const minAmountOut = (expectedOut * BigInt(10_000 - input.slippageBps)) / 10_000n;

  // One exact-input swap. The router pulls `amountIn` from this wallet's allowance and sends the output back to it.
  const swapInput = encodeAbiParameters(swapExactInParams, [
    {
      pools: [input.pool],
      tokenIn: buying ? input.usdc : input.token.address,
      amountIn: { mode: 0, value: input.amountIn },
      payerIsUser: true,
      minAmountOut,
      recipient: input.wallet,
    },
  ]);
  const data = encodeFunctionData({
    abi: routerAbi,
    functionName: "execute",
    args: [CL_SWAP_EXACT_IN, [swapInput], BigInt(input.nowSeconds + SWAP_DEADLINE_SECONDS)],
  });
  const suffix = input.dataSuffix && input.dataSuffix !== "0x" ? input.dataSuffix.slice(2) : "";
  return { to: input.router, data: `${data}${suffix}` as Hex };
}

/**
 * Checks the token is not paused and the wallet is authorized, approves the router if needed,
 * simulates, sends, and reads what moved from the receipt.
 * Throws `SwapRefusal` before anything is signed; the caller logs the message as the reason.
 */
export async function executeSwap(deps: SwapDeps, input: SwapInput): Promise<SwapResult> {
  const { client, send } = deps;
  if (input.pausedFeatures.length > 0) {
    throw new SwapRefusal(`${input.token.symbol} has paused features: ${input.pausedFeatures.join(", ")}.`);
  }
  if (input.router === null) throw new SwapRefusal("AERODROME_CL_ROUTER is not set, so swaps are off.");
  if (input.pool === null) throw new SwapRefusal(`No USDC pool is known for ${input.token.symbol}.`);
  // Only an explicit no stops here. An unreadable answer falls through to the simulation below.
  if ((await readAuthorized(client, input.token.address, input.wallet)) === false) {
    throw new SwapRefusal(`isAuthorized is false for this wallet on ${input.token.symbol}.`);
  }

  const router = input.router;
  const spent: Address = input.side === "buy" ? input.usdc : input.token.address;
  const allowance = (await client.readContract({
    address: spent,
    abi: erc20Abi,
    functionName: "allowance",
    args: [input.wallet, router],
  })) as bigint;
  if (allowance < input.amountIn) {
    // Approve the trade cap, not just this trade, so later trades skip the approval. The guard allows nothing larger.
    const cap = capInToken(spent, input.guard);
    if (cap === null || cap < input.amountIn) throw new SwapRefusal("Cannot size an approval for this token.");
    const approveData = encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [router, cap] });
    const approveHash = await send({
      to: spent,
      data: (input.dataSuffix && input.dataSuffix !== "0x" ? `${approveData}${input.dataSuffix.slice(2)}` : approveData) as Hex,
    });
    const approval = await client.waitForTransactionReceipt({ hash: approveHash, timeout: RECEIPT_TIMEOUT_MS });
    if (approval.status !== "success") throw new SwapRefusal(`The approval failed (${approveHash}).`);
  }

  const tx = buildSwapTx({
    side: input.side,
    amountIn: input.amountIn,
    token: input.token,
    usdc: input.usdc,
    router,
    pool: input.pool,
    wallet: input.wallet,
    priceUsdc: input.priceUsdc,
    slippageBps: slippageFor(input.gapBps, input.maxSlippageBps),
    nowSeconds: input.nowSeconds,
    dataSuffix: input.dataSuffix,
  });

  // A swap that would revert costs gas and fills nothing, so look first. This is also what catches a token
  // policy that blocks the wallet, since the transfer to it would revert here.
  try {
    await client.call({ account: input.wallet, to: tx.to, data: tx.data });
  } catch (error) {
    throw new SwapRefusal(`The swap would revert: ${shortError(error)}`);
  }

  const hash = await send(tx);
  const receipt = await client.waitForTransactionReceipt({ hash, timeout: RECEIPT_TIMEOUT_MS }).catch(() => null);
  if (!receipt) return { status: "unconfirmed", hash };
  if (receipt.status !== "success") return { status: "reverted", hash };

  const moved = movedByWallet(receipt.logs, input.wallet);
  const usdcAmount = input.side === "buy" ? moved.out(input.usdc) : moved.in(input.usdc);
  const tokenAmount = input.side === "buy" ? moved.in(input.token.address) : moved.out(input.token.address);
  // Layer-1 gas only. The Base L1 data fee is not in `effectiveGasPrice`.
  const gasCostWei = receipt.gasUsed * receipt.effectiveGasPrice;
  return { status: "filled", hash, usdcAmount, tokenAmount, gasCostWei };
}

type ReceiptLog = { address: Address; topics: readonly Hex[]; data: Hex };

/** Sums ERC-20 Transfer events into and out of the wallet, per token. */
export function movedByWallet(logs: readonly ReceiptLog[], wallet: Address) {
  const incoming = new Map<string, bigint>();
  const outgoing = new Map<string, bigint>();
  const me = wallet.toLowerCase();
  const parsed = parseEventLogs({ abi: erc20Abi, eventName: "Transfer", logs: logs as never, strict: false });
  for (const event of parsed) {
    const { from, to, value } = event.args as { from?: Address; to?: Address; value?: bigint };
    if (value === undefined) continue;
    const key = event.address.toLowerCase();
    if (to?.toLowerCase() === me) incoming.set(key, (incoming.get(key) ?? 0n) + value);
    if (from?.toLowerCase() === me) outgoing.set(key, (outgoing.get(key) ?? 0n) + value);
  }
  return {
    in: (token: Address) => incoming.get(token.toLowerCase()) ?? 0n,
    out: (token: Address) => outgoing.get(token.toLowerCase()) ?? 0n,
  };
}

function shortError(error: unknown): string {
  if (error instanceof Error) {
    const withShort = error as Error & { shortMessage?: string };
    return withShort.shortMessage ?? error.message.split("\n")[0];
  }
  return "unknown";
}
