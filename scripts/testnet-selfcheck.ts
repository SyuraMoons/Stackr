/**
 * Checks the Sepolia mocks against Stackr's real swap code on a local chain, without CDP or real funds.
 *
 *   anvil --chain-id 84532 --port 8547 &
 *   (cd contracts && forge build)
 *   npx tsx scripts/testnet-selfcheck.ts
 *
 * Deploys a 6-decimal mock USDC, a mock tNVDAc and the mock router. Pushes a price with lib/testnet.ts,
 * then buys and sells with lib/swap.ts `executeSwap`, every transaction judged by lib/guard.ts `checkTx`
 * first, the same as production. The router charges a 5 bp fee like the real pools, so a research-style
 * sell (gap 0) only fills if slippage falls back to the configured maximum rather than 1 bp.
 */
import { readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, formatUnits, http, parseUnits, type Abi, type Address, type Hex, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";

const RPC = process.env.SELFCHECK_RPC ?? "http://127.0.0.1:8547";
// Anvil's well-known dev keys. They only ever hold local test funds.
const DEPLOYER_KEY: Hex = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const AGENT_KEY: Hex = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const MAINNET_NVDAC_POOL: Address = "0x1111111111111111111111111111111111111111";

function artifact(name: string): { abi: Abi; bytecode: Hex } {
  const json = JSON.parse(readFileSync(`contracts/out/${name}.sol/${name}.json`, "utf8"));
  return { abi: json.abi, bytecode: json.bytecode.object };
}

async function main() {
  const deployer = privateKeyToAccount(DEPLOYER_KEY);
  const agent = privateKeyToAccount(AGENT_KEY);
  const chain = { ...baseSepolia, rpcUrls: { default: { http: [RPC] } } };
  const client = createPublicClient({ chain, transport: http(RPC) }) as unknown as PublicClient;
  const admin = createWalletClient({ account: deployer, chain, transport: http(RPC) });
  const agentWallet = createWalletClient({ account: agent, chain, transport: http(RPC) });
  await admin.sendTransaction({ to: agent.address, value: parseUnits("1", 18) });

  const token = artifact("MockStockToken");
  const router = artifact("MockMetarouter");
  async function deploy(art: { abi: Abi; bytecode: Hex }, args: unknown[]): Promise<Address> {
    const hash = await admin.deployContract({ abi: art.abi, bytecode: art.bytecode, args });
    const receipt = await client.waitForTransactionReceipt({ hash });
    return receipt.contractAddress!;
  }
  const write = async (address: Address, abi: Abi, functionName: string, args: unknown[]) =>
    client.waitForTransactionReceipt({ hash: await admin.writeContract({ address, abi, functionName, args }) });

  const usdc = await deploy(token, ["Mock USDC", "mUSDC", 6]);
  const nvda = await deploy(token, ["Testnet NVDAc", "tNVDAc", 8]);
  const routerAddress = await deploy(router, [usdc]);
  await write(nvda, token.abi, "setMinter", [routerAddress]);
  await write(usdc, token.abi, "setMinter", [deployer.address]);
  await write(usdc, token.abi, "mint", [agent.address, parseUnits("50", 6)]);
  await write(usdc, token.abi, "mint", [routerAddress, parseUnits("1000", 6)]);

  // Configure exactly as a Sepolia run would, before Stackr's modules read the environment.
  Object.assign(process.env, {
    NETWORK: "base-sepolia",
    WALLET_RPC_URL: RPC,
    USDC_ADDRESS: usdc,
    TOKEN_NVDAC: nvda,
    WATCHLIST: "NVDAc",
    AERODROME_CL_ROUTER: routerAddress,
    TESTNET_ORACLE_KEY: DEPLOYER_KEY,
    MAX_TRADE_USD: "25",
  });
  const { loadConfig } = await import("../lib/config");
  const { networkInfo } = await import("../lib/network");
  const { syncMockPrices } = await import("../lib/testnet");
  const { checkTx } = await import("../lib/guard");
  const { guardContextFor } = await import("../lib/guardContext");
  const { executeSwap, SwapRefusal } = await import("../lib/swap");
  const { readBalances } = await import("../lib/balances");

  const config = loadConfig();
  const info = networkInfo(config);
  const price = 127.821;
  const snapshot = {
    symbol: "NVDAc", published: 129.2, fresh: true, contractAddress: null, multiplier: 1, pausedFeatures: [],
    pool: price, poolAddress: MAINNET_NVDAC_POOL, roundTripBps: 10, thresholdBps: 100, reasonPrefix: "", poolMiss: null,
  };
  const sync = await syncMockPrices(config, [snapshot]);
  console.log("price sync:", sync);

  const tokenInfo = info.tokens[0];
  const ctx = () =>
    guardContextFor({
      info, config, owner: deployer.address, agentWallet: agent.address,
      prices: { NVDAc: price }, pools: { NVDAc: MAINNET_NVDAC_POOL },
    });
  let sent = 0;
  const deps = {
    client,
    send: async (tx: { to: Address; data?: Hex; value?: bigint }) => {
      const verdict = checkTx(tx, ctx());
      if (!verdict.ok) throw new SwapRefusal(`Guard refused: ${verdict.reason}`);
      sent += 1;
      return agentWallet.sendTransaction({ to: tx.to, data: tx.data, value: tx.value });
    },
  };
  const swap = async (side: "buy" | "sell", amountIn: bigint, gapBps: number) =>
    executeSwap(deps as never, {
      side, amountIn, token: tokenInfo, usdc: info.usdc, router: info.router, pool: MAINNET_NVDAC_POOL,
      wallet: agent.address, priceUsdc: price, gapBps, maxSlippageBps: config.maxSlippageBps, pausedFeatures: [],
      dataSuffix: (config.builderCodeSuffix as Hex | null) ?? null, nowSeconds: Math.floor(Date.now() / 1000), guard: ctx(),
    });

  const show = async (label: string) => {
    const b = await readBalances(info, agent.address, client);
    console.log(`${label}: USDC ${b.usdc.ui}, NVDAc ${b.tokens[0].ui} (shares ${b.tokens[0].shares})`);
  };
  let failures = 0;
  const expect = (ok: boolean, what: string) => {
    console.log(`${ok ? "PASS" : "FAIL"} ${what}`);
    if (!ok) failures += 1;
  };

  await show("start");
  const buy = await swap("buy", parseUnits("10", 6), 120);
  expect(buy.status === "filled", `buy $10 at gap 120 bps -> ${buy.status}`);
  if (buy.status === "filled") console.log(`  paid ${formatUnits(buy.usdcAmount, 6)} USDC, got ${formatUnits(buy.tokenAmount, 8)} NVDAc`);
  await show("after buy");

  const held = BigInt((await readBalances(info, agent.address, client)).tokens[0].raw);
  const research = await swap("sell", held / 2n, 0).then((r) => r.status, (error: Error) => `refused: ${error.message}`);
  expect(research === "filled", `research-style sell (gap 0) clears the 5 bp fee -> ${research}`);

  const rest = BigInt((await readBalances(info, agent.address, client)).tokens[0].raw);
  const sell = await swap("sell", rest, 120);
  expect(sell.status === "filled", `sell the rest at gap 120 bps -> ${sell.status}`);
  if (sell.status === "filled") console.log(`  sold ${formatUnits(sell.tokenAmount, 8)} NVDAc for ${formatUnits(sell.usdcAmount, 6)} USDC`);
  await show("after sells");

  // A fill worse than the price-implied minimum must revert on the router, not just in our code.
  const set = await write(routerAddress, router.abi, "setFeeBps", [100n]).then(() => true);
  const worse = await swap("buy", parseUnits("5", 6), 50).then((r) => r.status, (error: Error) => `refused: ${error.message}`);
  expect(set && worse.includes("too little received"), `a fill 100 bps worse than a 50 bps limit is stopped -> ${worse}`);

  const rogue = checkTx({ to: usdc, data: ("0xa9059cbb" + "00".repeat(12) + "dead".repeat(10) + "00".repeat(31) + "01") as Hex }, ctx());
  expect(!rogue.ok, `guard refuses a USDC transfer to a stranger -> ${rogue.ok ? "allowed" : rogue.reason}`);

  console.log(failures === 0 ? "ALL PASS" : `${failures} FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
