import { decodeFunctionData, encodeFunctionData, erc20Abi, parseAbi, type Address, type Hex } from "viem";

/**
 * The signing guard. The server holds the agent wallets' keys, so every transaction passes through
 * `checkTx` before a signature is requested. It is pure: no network, no clock, no config reads.
 *
 * Allowed:
 *   - a transfer of USDC, a watched token, or ETH to the owner (a withdrawal),
 *   - an approve of USDC or a watched token to the router, inside the cap,
 *   - one exactInputSingle on the router between USDC and a watched token, inside the cap and slippage.
 * Everything else is refused, including anything with extra calldata.
 */

export const routerAbi = parseAbi([
  "function exactInputSingle((address tokenIn, address tokenOut, int24 tickSpacing, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)",
]);

export const TICK_SPACING = 10;
/** A swap deadline further away than this is refused. */
export const MAX_DEADLINE_SECONDS = 600;

export type GuardToken = {
  symbol: string;
  address: Address;
  decimals: number;
  /** USDC per token, from the pool. Needed to cap and price-check swaps that sell the token. */
  priceUsdc: number | null;
};

export type GuardContext = {
  owner: Address;
  agentWallet: Address;
  usdc: Address;
  tokens: GuardToken[];
  router: Address | null;
  /** USDC base units (6 decimals). */
  maxTradeUsdc: bigint;
  /** Most a swap's minimum output may sit below the price-implied output. */
  maxSlippageBps: number;
  /** Unix seconds. */
  nowSeconds: number;
  /** ERC-8021 Builder Code bytes, accepted on the end of swap calldata and nowhere else. */
  dataSuffix?: Hex | null;
};

export type GuardTx = { to: Address; data?: Hex; value?: bigint };

export type GuardKind = "withdraw" | "withdraw-eth" | "approve" | "swap";
export type GuardResult = { ok: true; kind: GuardKind } | { ok: false; reason: string };

const refuse = (reason: string): GuardResult => ({ ok: false, reason });
const same = (left: string, right: string) => left.toLowerCase() === right.toLowerCase();

export function checkTx(tx: GuardTx, ctx: GuardContext): GuardResult {
  const value = tx.value ?? 0n;
  const rawData = (tx.data ?? "0x").toLowerCase() as Hex;

  // A bare ETH send is a withdrawal of leftover gas money, and only to the owner.
  if (rawData === "0x") {
    if (value > 0n && same(tx.to, ctx.owner)) return { ok: true, kind: "withdraw-eth" };
    return refuse("A plain ETH send is allowed only to the owner.");
  }

  const isToken = ctx.tokens.some((token) => same(token.address, tx.to));
  const isUsdc = same(tx.to, ctx.usdc);
  const isRouter = ctx.router !== null && same(tx.to, ctx.router);
  if (!isToken && !isUsdc && !isRouter) return refuse("This contract is not on the allowlist.");
  if (value !== 0n) return refuse("Calls to contracts may not carry ETH.");

  const data = stripSuffix(rawData, isRouter ? ctx.dataSuffix : null);

  if (isRouter) return checkSwap(data, ctx);
  return checkErc20(tx.to, data, ctx);
}

function stripSuffix(data: Hex, suffix: Hex | null | undefined): Hex {
  if (!suffix || suffix === "0x") return data;
  const tail = suffix.toLowerCase();
  return data.length > tail.length && data.endsWith(tail.slice(2)) ? (data.slice(0, data.length - (tail.length - 2)) as Hex) : data;
}

function checkErc20(to: Address, data: Hex, ctx: GuardContext): GuardResult {
  let decoded;
  try {
    decoded = decodeFunctionData({ abi: erc20Abi, data });
  } catch {
    return refuse("Unknown function on a token.");
  }

  if (decoded.functionName === "transfer") {
    const [recipient, amount] = decoded.args;
    if (!canonical(erc20Abi, "transfer", [recipient, amount], data)) return refuse("Malformed transfer data.");
    if (!same(recipient, ctx.owner)) return refuse("Tokens can only be sent to the owner.");
    return { ok: true, kind: "withdraw" };
  }

  if (decoded.functionName === "approve") {
    const [spender, amount] = decoded.args;
    if (!canonical(erc20Abi, "approve", [spender, amount], data)) return refuse("Malformed approve data.");
    if (ctx.router === null || !same(spender, ctx.router)) return refuse("Approvals are allowed only to the router.");
    const limit = capInToken(to, ctx);
    if (limit === null) return refuse("No price for this token, so an approval cannot be capped.");
    if (amount > limit) return refuse("Approval is larger than the trade cap.");
    return { ok: true, kind: "approve" };
  }

  return refuse(`${decoded.functionName} is not allowed.`);
}

/** The trade cap expressed in `token`'s own base units, or null when it cannot be priced. */
function capInToken(token: Address, ctx: GuardContext): bigint | null {
  if (same(token, ctx.usdc)) return ctx.maxTradeUsdc;
  const watched = ctx.tokens.find((candidate) => same(candidate.address, token));
  const priceMicro = watched ? microPrice(watched.priceUsdc) : null;
  if (!watched || priceMicro === null) return null;
  // cap USDC / price = tokens, scaled to the token's decimals.
  return (ctx.maxTradeUsdc * 10n ** BigInt(watched.decimals)) / priceMicro;
}

function microPrice(price: number | null): bigint | null {
  if (price === null || !Number.isFinite(price) || price <= 0) return null;
  const micro = BigInt(Math.round(price * 1_000_000));
  return micro > 0n ? micro : null;
}

function checkSwap(data: Hex, ctx: GuardContext): GuardResult {
  let decoded;
  try {
    decoded = decodeFunctionData({ abi: routerAbi, data });
  } catch {
    return refuse("Unknown function on the router.");
  }
  if (decoded.functionName !== "exactInputSingle") return refuse(`${decoded.functionName} is not allowed.`);
  const [params] = decoded.args;
  if (!canonical(routerAbi, "exactInputSingle", [params], data)) return refuse("Malformed swap data.");

  if (!same(params.recipient, ctx.agentWallet)) return refuse("Swap output must come back to the agent wallet.");
  if (params.tickSpacing !== TICK_SPACING) return refuse("Swap uses a pool the guard does not know.");
  if (params.amountIn <= 0n) return refuse("Swap amount must be positive.");

  const deadline = Number(params.deadline);
  if (params.deadline > BigInt(Number.MAX_SAFE_INTEGER) || deadline < ctx.nowSeconds) return refuse("Swap deadline has passed.");
  if (deadline > ctx.nowSeconds + MAX_DEADLINE_SECONDS) return refuse("Swap deadline is too far away.");

  const buying = same(params.tokenIn, ctx.usdc);
  const selling = same(params.tokenOut, ctx.usdc);
  if (buying === selling) return refuse("A swap must have USDC on exactly one side.");
  const stockAddress = buying ? params.tokenOut : params.tokenIn;
  const stock = ctx.tokens.find((token) => same(token.address, stockAddress));
  if (!stock) return refuse("The other side of the swap is not a watched token.");

  const priceMicro = microPrice(stock.priceUsdc);
  if (priceMicro === null) return refuse("No price for this token, so the swap cannot be capped or checked.");

  const stockUnit = 10n ** BigInt(stock.decimals);
  // Both amounts are in base units. `priceMicro` is USDC per whole token times 1e6.
  const usdcIn = buying ? params.amountIn : (params.amountIn * priceMicro) / stockUnit;
  if (usdcIn > ctx.maxTradeUsdc) return refuse("Swap is larger than the trade cap.");

  const expectedOut = buying ? (params.amountIn * stockUnit) / priceMicro : (params.amountIn * priceMicro) / stockUnit;
  const floor = (expectedOut * BigInt(10_000 - ctx.maxSlippageBps)) / 10_000n;
  if (params.amountOutMinimum < floor) return refuse("Swap allows more slippage than the limit.");

  return { ok: true, kind: "swap" };
}

/** True when re-encoding the decoded arguments gives back exactly `data`. Rules out trailing bytes and odd encodings. */
function canonical(abi: readonly unknown[], functionName: string, args: readonly unknown[], data: Hex): boolean {
  try {
    const encoded = encodeFunctionData({ abi, functionName, args } as Parameters<typeof encodeFunctionData>[0]);
    return encoded.toLowerCase() === data.toLowerCase();
  } catch {
    return false;
  }
}
