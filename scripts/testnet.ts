/**
 * Base Sepolia setup for Stackr: mock stock tokens and a mock Metarouter, so the real agent code
 * (rule, guard, swap, CDP signing) can trade on testnet. Prices still come from Base mainnet.
 *
 *   npx tsx scripts/testnet.ts key                  # makes TESTNET_ORACLE_KEY in .env.sepolia (testnet only)
 *   npx tsx scripts/testnet.ts deploy               # forge build, deploy tokens + router, write .env.sepolia
 *   npx tsx scripts/testnet.ts fund <address>       # CDP faucet: Sepolia ETH and USDC to any address
 *   npx tsx scripts/testnet.ts price                # push mainnet pool prices to the router now
 *   npx tsx scripts/testnet.ts seed <wallet> <symbol> <usd>   # mint that much mock stock, to try a sell
 *   npx tsx scripts/testnet.ts rescan <gap|research> <fromBlock>   # find deposits from that block on (USDC and stock sent in)
 *   npx tsx scripts/testnet.ts status               # router prices, reserve, and Sepolia agent wallets
 *
 * Then run the app on Sepolia with `npm run dev:sepolia` (port 3001, its own database).
 * The worker and the Run button push prices to the router before each run, using TESTNET_ORACLE_KEY.
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { CdpClient } from "@coinbase/cdp-sdk";
import { createWalletClient, erc20Abi, formatUnits, getAddress, http, parseAbi, type Abi, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";

const SEPOLIA_ENV = ".env.sepolia";
const ORACLE_COMMENT = "# Base Sepolia only: owns the mock router and pushes its prices. Holds testnet ETH only.";
const SEPOLIA_RPC = process.env.WALLET_RPC_URL ?? "https://sepolia.base.org";
const tokenAbi = parseAbi(["function setMinter(address minter)", "function minter() view returns (address)"]);

function loadSepoliaEnv() {
  if (!existsSync(SEPOLIA_ENV)) return;
  for (const line of readFileSync(SEPOLIA_ENV, "utf8").split("\n")) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2];
  }
}

function artifact(name: string): { abi: Abi; bytecode: Hex } {
  const json = JSON.parse(readFileSync(`contracts/out/${name}.sol/${name}.json`, "utf8"));
  return { abi: json.abi, bytecode: json.bytecode.object };
}

function cdp(): CdpClient {
  for (const key of ["CDP_API_KEY_ID", "CDP_API_KEY_SECRET", "CDP_WALLET_SECRET"]) {
    if (!process.env[key]) throw new Error(`${key} is not set in .env.local`);
  }
  return new CdpClient();
}

async function main() {
  // Sepolia values first, then .env.local for keys. Neither overrides what the shell already set.
  loadSepoliaEnv();
  process.env.NETWORK ??= "base-sepolia";
  await import("../worker/env");
  const { loadConfig } = await import("../lib/config");
  const { networkInfo } = await import("../lib/network");
  const { publicClientFor, readBalances } = await import("../lib/balances");
  const { mockRouterAbi, oracleKey, syncMockPrices } = await import("../lib/testnet");

  const [command, ...args] = process.argv.slice(2);
  const config = loadConfig();
  if (config.network !== "base-sepolia") throw new Error("NETWORK must be base-sepolia for this script.");
  const info = networkInfo(config);
  const client = publicClientFor(info);

  const oracle = () => {
    const key = oracleKey();
    if (!key) throw new Error("No TESTNET_ORACLE_KEY. Run `npx tsx scripts/testnet.ts key` first.");
    const account = privateKeyToAccount(key);
    return { account, wallet: createWalletClient({ account, chain: baseSepolia, transport: http(SEPOLIA_RPC) }) };
  };

  if (command === "key") {
    if (oracleKey()) {
      console.log(`TESTNET_ORACLE_KEY already set. Oracle address: ${privateKeyToAccount(oracleKey()!).address}`);
      return;
    }
    const key = generatePrivateKey();
    // .env.sepolia, not .env.local: the mainnet server and worker must never load this key.
    appendFileSync(SEPOLIA_ENV, `\n${ORACLE_COMMENT}\nTESTNET_ORACLE_KEY=${key}\n`, { mode: 0o600 });
    console.log(`Wrote TESTNET_ORACLE_KEY to ${SEPOLIA_ENV}. Oracle address: ${privateKeyToAccount(key).address}`);
    console.log("Fund it with: npx tsx scripts/testnet.ts fund <that address> eth");
    return;
  }

  if (command === "fund") {
    const address = getAddress(args[0] ?? "");
    const which = (args[1] ?? "both") as "eth" | "usdc" | "both";
    const tokens: ("eth" | "usdc")[] = which === "both" ? ["eth", "usdc"] : [which];
    for (const token of tokens) {
      const { transactionHash } = await cdp().evm.requestFaucet({ address, network: "base-sepolia", token });
      console.log(`faucet ${token} -> ${address}: https://sepolia.basescan.org/tx/${transactionHash}`);
    }
    return;
  }

  if (command === "deploy") {
    execFileSync("forge", ["build"], { cwd: "contracts", stdio: "inherit" });
    const { account, wallet } = oracle();
    const token = artifact("MockStockToken");
    const router = artifact("MockMetarouter");
    const deploy = async (art: { abi: Abi; bytecode: Hex }, ctorArgs: unknown[]) => {
      const hash = await wallet.deployContract({ abi: art.abi, bytecode: art.bytecode, args: ctorArgs });
      const receipt = await client.waitForTransactionReceipt({ hash });
      if (!receipt.contractAddress) throw new Error(`deploy failed: ${hash}`);
      return receipt.contractAddress;
    };
    console.log(`deployer ${account.address}, USDC ${info.usdc}`);
    const routerAddress = await deploy(router, [info.usdc]);
    console.log(`MockMetarouter ${routerAddress}`);
    const lines = [
      "# Base Sepolia run of Stackr. Loaded by `npm run dev:sepolia` and scripts/testnet.ts. Gitignored. Holds the throwaway testnet oracle key: never commit, never copy into .env.local, never put a mainnet key here.",
      "NETWORK=base-sepolia",
      "PORT=3001",
      "DATABASE_PATH=./data/stackr-sepolia.sqlite",
      `AERODROME_CL_ROUTER=${routerAddress}`,
    ];
    for (const symbol of config.watchlist) {
      const address = await deploy(token, [`Testnet ${symbol}`, `t${symbol}`, 8]);
      const hash = await wallet.writeContract({ address, abi: tokenAbi, functionName: "setMinter", args: [routerAddress] });
      await client.waitForTransactionReceipt({ hash });
      console.log(`t${symbol} ${address}`);
      lines.push(`TOKEN_${symbol.toUpperCase()}=${address}`);
    }
    // Rewriting the file must not lose the oracle key, which owns the router just deployed.
    lines.push(ORACLE_COMMENT, `TESTNET_ORACLE_KEY=${oracleKey()}`);
    writeFileSync(SEPOLIA_ENV, `${lines.join("\n")}\n`, { mode: 0o600 });
    console.log(`Wrote ${SEPOLIA_ENV}. Next: npx tsx scripts/testnet.ts price`);
    return;
  }

  if (command === "price") {
    const { readMarket } = await import("../lib/market");
    const market = await readMarket(config);
    for (const s of market) console.log(`${s.symbol}: published ${s.published}, mainnet pool ${s.pool} (${s.poolAddress ?? s.poolMiss})`);
    console.log(await syncMockPrices(config, market));
    return;
  }

  if (command === "seed") {
    const [walletArg, symbol, usdArg] = args;
    const target = info.tokens.find((t) => t.symbol === symbol);
    if (!target || !info.router) throw new Error(`Unknown symbol ${symbol}, or no router.`);
    const price = (await client.readContract({ address: info.router, abi: mockRouterAbi, functionName: "priceMicro", args: [target.address] })) as bigint;
    if (price === 0n) throw new Error("The router has no price yet. Run `price` first.");
    const usdMicro = BigInt(Math.round(Number(usdArg) * 1e6));
    const amount = (usdMicro * 10n ** 8n) / price;
    const { wallet } = oracle();
    const hash = await wallet.writeContract({ address: info.router, abi: mockRouterAbi, functionName: "seed", args: [target.address, getAddress(walletArg), amount] });
    await client.waitForTransactionReceipt({ hash });
    console.log(`seeded ${formatUnits(amount, 8)} t${symbol} to ${walletArg}: https://sepolia.basescan.org/tx/${hash}`);
    return;
  }

  if (command === "rescan") {
    const agent = args[0] as "gap" | "research";
    const fromBlock = Number(args[1]);
    if ((agent !== "gap" && agent !== "research") || !Number.isInteger(fromBlock) || fromBlock < 0) throw new Error("Usage: rescan <gap|research> <fromBlock>");
    const { walletsForNetwork, rewindScan, ledgerForWallet } = await import("../lib/db");
    const { syncDeposits } = await import("../lib/deposits");
    for (const w of walletsForNetwork(config.databasePath, config.network, agent)) {
      rewindScan(config.databasePath, w.id, fromBlock);
      let recorded = 0;
      for (let caughtUp = false; !caughtUp; ) {
        const [fresh] = walletsForNetwork(config.databasePath, config.network, agent).filter((row) => row.id === w.id);
        const result = await syncDeposits(config.databasePath, info, fresh);
        recorded += result.recorded;
        caughtUp = result.caughtUp;
      }
      console.log(`${agent} wallet ${w.address}: ${recorded} new deposit(s); ledger now has ${ledgerForWallet(config.databasePath, w.id).length}`);
    }
    return;
  }

  if (command === "status") {
    if (!info.router) throw new Error("No AERODROME_CL_ROUTER. Run deploy first.");
    const read = (functionName: string, fnArgs: unknown[] = []) =>
      client.readContract({ address: info.router!, abi: mockRouterAbi, functionName: functionName as never, args: fnArgs as never });
    const reserve = (await client.readContract({ address: info.usdc, abi: erc20Abi, functionName: "balanceOf", args: [info.router] })) as bigint;
    console.log(`router ${info.router}  owner ${await read("owner")}  fee ${await read("feeBps")} bps  USDC reserve ${formatUnits(reserve, 6)}`);
    for (const t of info.tokens) {
      const price = (await read("priceMicro", [t.address])) as bigint;
      const at = Number(await read("priceUpdatedAt", [t.address]));
      console.log(`  ${t.symbol} ${t.address}  price ${formatUnits(price, 6)}  updated ${at ? new Date(at * 1000).toISOString() : "never"}`);
    }
    const { walletsForNetwork } = await import("../lib/db");
    for (const agent of ["gap", "research"] as const) {
      for (const w of walletsForNetwork(config.databasePath, config.network, agent)) {
        const b = await readBalances(info, getAddress(w.address), client);
        const held = b.tokens.map((t) => `${t.symbol} ${t.ui}`).join(", ");
        console.log(`${agent} wallet ${w.address}: ETH ${b.eth.ui}, USDC ${b.usdc.ui}, ${held}`);
      }
    }
    return;
  }

  console.log("commands: key | deploy | fund <address> [eth|usdc] | price | seed <wallet> <symbol> <usd> | status");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
