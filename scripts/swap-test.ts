/**
 * One real swap, by hand, before anything is built on top of it.
 *
 *   npx tsx scripts/swap-test.ts create
 *   (send the printed address ~5 USDC and a little ETH for gas on Base mainnet)
 *   npx tsx scripts/swap-test.ts check
 *   npx tsx scripts/swap-test.ts buy 5            # USDC -> NVDAc
 *   npx tsx scripts/swap-test.ts sell all         # NVDAc -> USDC
 *
 * Options:  --path cdp|direct   cdp = Coinbase swap API (default), direct = Aerodrome router
 *           --token NVDAc       any symbol in KNOWN_TOKENS
 *
 * Needs CDP_API_KEY_ID, CDP_API_KEY_SECRET, CDP_WALLET_SECRET in .env.local.
 * The direct path also needs AERODROME_CL_ROUTER and AERODROME_CL_QUOTER, copied from Aerodrome's
 * official deployments list. The script checks router.factory() against the pool factory before use.
 * Spends real money on mainnet. Every swap is capped by SWAP_TEST_MAX_USD (default 5).
 */
import "../worker/env";
import { CdpClient } from "@coinbase/cdp-sdk";
import {
  createPublicClient,
  encodeFunctionData,
  erc20Abi,
  formatUnits,
  getAddress,
  http,
  parseAbi,
  parseUnits,
  type Address,
  type Hex,
} from "viem";
import { base } from "viem/chains";
import { loadConfig } from "../lib/config";
import { CL_FACTORY, knownToken, readPoolQuote, USDC } from "../lib/pool";
import { fetchPublished } from "../lib/quotes";

const WALLET_NAME = "stackr-swap-test";
const NETWORK = "base" as const;
const SLIPPAGE_BPS = 100;

const tokenAbi = parseAbi([
  "function isAuthorized(address account) view returns (bool)",
  "function balanceOfUI(address account) view returns (uint256)",
  "function uiMultiplier() view returns (uint256)",
]);
const routerAbi = parseAbi([
  "function factory() view returns (address)",
  "function exactInputSingle((address tokenIn, address tokenOut, int24 tickSpacing, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)",
]);
const quoterAbi = parseAbi([
  "function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, int24 tickSpacing, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)",
]);

const config = loadConfig();
const publicClient = createPublicClient({ chain: base, transport: http(config.rpcUrl) });
const maxUsd = Number(process.env.SWAP_TEST_MAX_USD ?? 5);

function flag(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

function cdp(): CdpClient {
  for (const key of ["CDP_API_KEY_ID", "CDP_API_KEY_SECRET", "CDP_WALLET_SECRET"]) {
    if (!process.env[key]) throw new Error(`${key} is not set in .env.local`);
  }
  return new CdpClient();
}

async function account() {
  return cdp().evm.getOrCreateAccount({ name: WALLET_NAME });
}

async function resolveToken(): Promise<{ symbol: string; address: Address }> {
  const symbol = flag("token") ?? "NVDAc";
  const published = await fetchPublished(symbol).catch(() => null);
  const address = published?.contractAddress ?? knownToken(symbol);
  if (!address) throw new Error(`no contract address for ${symbol}`);
  return { symbol, address: getAddress(address) };
}

async function balances(owner: Address, token: Address) {
  const [eth, usdc, stock] = await Promise.all([
    publicClient.getBalance({ address: owner }),
    publicClient.readContract({ address: USDC, abi: erc20Abi, functionName: "balanceOf", args: [owner] }),
    publicClient.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [owner] }),
  ]);
  return { eth, usdc, stock };
}

async function create() {
  const wallet = await account();
  console.log(`Wallet "${WALLET_NAME}": ${wallet.address}`);
  console.log(`Send it about ${maxUsd} USDC and a little ETH (~0.0005) for gas on Base mainnet, then run: check`);
}

async function check() {
  const wallet = await account();
  const token = await resolveToken();
  const held = await balances(wallet.address, token.address);
  console.log(`wallet            ${wallet.address}`);
  console.log(`ETH               ${formatUnits(held.eth, 18)}`);
  console.log(`USDC              ${formatUnits(held.usdc, 6)}`);
  console.log(`${token.symbol.padEnd(17)} ${formatUnits(held.stock, 8)} tokens`);

  const authorized = await publicClient
    .readContract({ address: token.address, abi: tokenAbi, functionName: "isAuthorized", args: [wallet.address] })
    .catch((error: Error) => `unreadable (${error.message.split("\n")[0]})`);
  console.log(`isAuthorized      ${authorized}`);
  if (authorized === false) console.log("  ^ STOP: this wallet may not hold the token. That is the finding. Do not swap.");

  const published = await fetchPublished(token.symbol).catch(() => null);
  console.log(`published value   ${published?.published ?? "unavailable"} (multiplier ${published?.multiplier ?? "?"})`);
  const quote = await readPoolQuote({
    rpcUrl: config.rpcUrl,
    symbol: token.symbol,
    tokenAddress: token.address,
    maxTradeUsd: maxUsd,
  });
  console.log(
    quote.ok
      ? `pool price        ${quote.price} USDC, round trip ${quote.roundTripBps} bps for ${maxUsd} USDC`
      : `pool             ${quote.reason}`,
  );
}

type Direction = { from: Address; to: Address; amount: bigint };

async function swap(direction: Direction, path: string): Promise<Hex> {
  const wallet = await account();
  if (path === "cdp") {
    const result = await wallet.swap({
      network: NETWORK,
      fromToken: direction.from,
      toToken: direction.to,
      fromAmount: direction.amount,
      slippageBps: SLIPPAGE_BPS,
    });
    return result.transactionHash;
  }
  if (path !== "direct") throw new Error("--path must be cdp or direct");

  const routerEnv = process.env.AERODROME_CL_ROUTER;
  const quoterEnv = process.env.AERODROME_CL_QUOTER;
  if (!routerEnv || !quoterEnv) throw new Error("set AERODROME_CL_ROUTER and AERODROME_CL_QUOTER for --path direct");
  const router = getAddress(routerEnv);
  const routerFactory = await publicClient.readContract({ address: router, abi: routerAbi, functionName: "factory" });
  if (getAddress(routerFactory) !== CL_FACTORY) {
    throw new Error(`router.factory() is ${routerFactory}, not the pool factory ${CL_FACTORY}. Wrong router.`);
  }

  const quoted = await publicClient.simulateContract({
    address: getAddress(quoterEnv),
    abi: quoterAbi,
    functionName: "quoteExactInputSingle",
    args: [{ tokenIn: direction.from, tokenOut: direction.to, amountIn: direction.amount, tickSpacing: 10, sqrtPriceLimitX96: 0n }],
  });
  const expectedOut = quoted.result[0];
  const minOut = (expectedOut * BigInt(10_000 - SLIPPAGE_BPS)) / 10_000n;
  console.log(`quoter expects ${expectedOut} out, minimum ${minOut}`);

  const allowance = await publicClient.readContract({
    address: direction.from,
    abi: erc20Abi,
    functionName: "allowance",
    args: [wallet.address, router],
  });
  if (allowance < direction.amount) {
    const { transactionHash } = await wallet.sendTransaction({
      network: NETWORK,
      transaction: {
        to: direction.from,
        data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [router, direction.amount] }),
      },
    });
    await publicClient.waitForTransactionReceipt({ hash: transactionHash });
    console.log(`approve ${transactionHash}`);
  }

  const params = {
    tokenIn: direction.from,
    tokenOut: direction.to,
    tickSpacing: 10,
    recipient: wallet.address,
    deadline: BigInt(Math.floor(Date.now() / 1000) + 300),
    amountIn: direction.amount,
    amountOutMinimum: minOut,
    sqrtPriceLimitX96: 0n,
  };
  // A dry run first. A wrong ABI or a policy block fails here, not on chain.
  await publicClient.simulateContract({
    account: wallet.address,
    address: router,
    abi: routerAbi,
    functionName: "exactInputSingle",
    args: [params],
  });
  const { transactionHash } = await wallet.sendTransaction({
    network: NETWORK,
    transaction: {
      to: router,
      data: encodeFunctionData({ abi: routerAbi, functionName: "exactInputSingle", args: [params] }),
    },
  });
  return transactionHash;
}

async function trade(side: "buy" | "sell", amountArg: string | undefined) {
  const wallet = await account();
  const token = await resolveToken();
  const path = flag("path") ?? "cdp";
  const before = await balances(wallet.address, token.address);

  let direction: Direction;
  if (side === "buy") {
    const usd = Number(amountArg);
    if (!(usd > 0)) throw new Error("buy needs an amount in USDC, e.g. buy 5");
    if (usd > maxUsd) throw new Error(`refusing ${usd} USDC: SWAP_TEST_MAX_USD is ${maxUsd}`);
    direction = { from: USDC, to: token.address, amount: parseUnits(String(usd), 6) };
  } else {
    const amount = amountArg === "all" || !amountArg ? before.stock : parseUnits(amountArg, 8);
    if (amount <= 0n || amount > before.stock) throw new Error("nothing to sell, or more than the wallet holds");
    direction = { from: token.address, to: USDC, amount };
  }
  const maxAtomic = parseUnits(String(maxUsd), 6);
  if (direction.from === USDC && direction.amount > maxAtomic) throw new Error("over the cap");

  console.log(`${side} via ${path}: ${direction.amount} of ${direction.from}`);
  const hash = await swap(direction, path);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  const after = await balances(wallet.address, token.address);

  const usdcDelta = after.usdc - before.usdc;
  const stockDelta = after.stock - before.stock;
  const gasWei = receipt.gasUsed * receipt.effectiveGasPrice;
  console.log(`tx        ${hash}  (${receipt.status})`);
  console.log(`USDC      ${formatUnits(usdcDelta, 6)}`);
  console.log(`${token.symbol.padEnd(9)} ${formatUnits(stockDelta, 8)}`);
  console.log(`gas       ${formatUnits(gasWei, 18)} ETH, wallet ETH ${formatUnits(before.eth, 18)} -> ${formatUnits(after.eth, 18)}`);
  if (usdcDelta !== 0n && stockDelta !== 0n) {
    const usdc = Math.abs(Number(formatUnits(usdcDelta, 6)));
    const tokens = Math.abs(Number(formatUnits(stockDelta, 8)));
    console.log(`fill      ${(usdc / tokens).toFixed(4)} USDC per token`);
  }
  console.log("Record in BUILD_PLAN.md: path used, authorized, gas model, fill price vs pool price.");
}

const [command, argument] = process.argv.slice(2);
const run = { create, check, buy: () => trade("buy", argument), sell: () => trade("sell", argument) }[
  command as "create" | "check" | "buy" | "sell"
];
if (!run) {
  console.error("usage: tsx scripts/swap-test.ts create | check | buy <usd> | sell <all|amount> [--path cdp|direct] [--token NVDAc]");
  process.exit(1);
}
run().catch((error: Error) => {
  console.error(error.message);
  process.exit(1);
});
