/**
 * One real swap, by hand, before anything is built on top of it.
 *
 *   npx tsx scripts/swap-test.ts create
 *   (send the printed address ~5 USDC and a little ETH for gas on Base mainnet)
 *   npx tsx scripts/swap-test.ts check
 *   npx tsx scripts/swap-test.ts buy 5            # USDC -> NVDAc
 *   npx tsx scripts/swap-test.ts sell all         # NVDAc -> USDC
 *
 * Options:  --path cdp|direct   cdp = Coinbase swap API (default), direct = Aerodrome Metarouter
 *           --token NVDAc       any symbol in KNOWN_TOKENS
 *
 * Needs CDP_API_KEY_ID, CDP_API_KEY_SECRET, CDP_WALLET_SECRET in .env.local.
 * The direct path also needs AERODROME_CL_ROUTER (the Metarouter, see .env.example). It builds the swap
 * with lib/swap.ts, the same code the agent uses, and checks the router's factory registry knows the pool.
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
import { checkTx } from "../lib/guard";
import { guardContextFor } from "../lib/guardContext";
import { networkInfo, STOCK_TOKEN_DECIMALS } from "../lib/network";
import { knownToken, readPoolQuote, USDC } from "../lib/pool";
import { fetchPublished } from "../lib/quotes";
import { buildSwapTx, slippageFor } from "../lib/swap";

const WALLET_NAME = "stackr-swap-test";
const NETWORK = "base" as const;
const SLIPPAGE_BPS = 100;

const tokenAbi = parseAbi([
  "function isAuthorized(address account) view returns (bool)",
  "function balanceOfUI(address account) view returns (uint256)",
  "function uiMultiplier() view returns (uint256)",
]);
const routerAbi = parseAbi(["function FACTORY_REGISTRY() view returns (address)"]);
const registryAbi = parseAbi(["function targetToFactory(address target) view returns (address)"]);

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
  if (typeof authorized === "string") {
    console.log("  ^ not callable on this token (it reverts). A policy block would show up as a failed dry run when swapping.");
  }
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
  if (!routerEnv) throw new Error("set AERODROME_CL_ROUTER for --path direct (see .env.example)");
  const router = getAddress(routerEnv);

  const token = await resolveToken();
  const buying = getAddress(direction.from) === getAddress(USDC);
  const quote = await readPoolQuote({
    rpcUrl: config.rpcUrl,
    symbol: token.symbol,
    tokenAddress: token.address,
    maxTradeUsd: maxUsd,
  });
  if (!quote.ok) throw new Error(`no pool quote for ${token.symbol}: ${quote.reason}`);

  // The router only swaps through pools its own registry knows. Check before spending gas on an approval.
  const registry = await publicClient.readContract({ address: router, abi: routerAbi, functionName: "FACTORY_REGISTRY" });
  const poolFactory = await publicClient.readContract({
    address: registry,
    abi: registryAbi,
    functionName: "targetToFactory",
    args: [quote.pool],
  });
  if (getAddress(poolFactory) === "0x0000000000000000000000000000000000000000") {
    throw new Error(`The router's registry does not know pool ${quote.pool}. Wrong router for these pools.`);
  }

  // The minimum output comes from the pool price, with slippage no wider than the limit.
  const info = networkInfo(config, process.env);
  const nowSeconds = Math.floor(Date.now() / 1000);
  const tx = buildSwapTx({
    side: buying ? "buy" : "sell",
    amountIn: direction.amount,
    token: { symbol: token.symbol, address: token.address, decimals: STOCK_TOKEN_DECIMALS },
    usdc: getAddress(USDC),
    router,
    pool: quote.pool,
    wallet: getAddress(wallet.address),
    priceUsdc: quote.price,
    slippageBps: slippageFor(SLIPPAGE_BPS, SLIPPAGE_BPS),
    nowSeconds,
    dataSuffix: (config.builderCodeSuffix as Hex | null) ?? null,
  });
  // The same guard the agent uses. A test swap the guard would refuse is not a test of the agent.
  const guard = guardContextFor({
    info: { ...info, router },
    config,
    owner: wallet.address,
    agentWallet: wallet.address,
    prices: { [token.symbol]: quote.price },
    pools: { [token.symbol]: quote.pool },
    nowSeconds,
  });
  const verdict = checkTx(tx, guard);
  if (!verdict.ok) throw new Error(`The guard would refuse this swap: ${verdict.reason}`);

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

  // A dry run first. A wrong encoding or a policy block fails here, not on chain.
  await publicClient.call({ account: wallet.address, to: tx.to, data: tx.data });
  const { transactionHash } = await wallet.sendTransaction({
    network: NETWORK,
    transaction: { to: tx.to, data: tx.data },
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
