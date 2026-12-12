import { Attribution } from "ox/erc8021";
import { demoSwingFrom } from "./testnetDemo";

export type NetworkId = "base" | "base-sepolia";

export type Config = {
  /** Which chain agent wallets live on. Sign-in is always on Base. */
  network: NetworkId;
  /** Base mainnet. Market data and sign-in checks read from here. */
  rpcUrl: string;
  /** RPC for the chain agent wallets live on. Same as `rpcUrl` on mainnet. */
  walletRpcUrl: string;
  /** Largest gap, in basis points, between a swap's minimum output and the quoted output. */
  maxSlippageBps: number;
  /** ERC-8021 Builder Code suffix appended to swap calldata, or null. */
  builderCodeSuffix: string | null;
  databasePath: string;
  watchlist: string[];
  minGapBps: number;
  maxTradeUsd: number;
  /** Most the gap agent may hold of one stock, in USDC: the larger of its pool value and what was paid. Bounds repeat buys into a gap that stays open. */
  maxPositionUsd: number;
  tickMs: number;
  /** Names the research agent trades. Each needs an entry in lib/research/companies.ts. */
  researchSymbols: string[];
  /** Tiingo key for daily candles of the underlying stock. Null until set. */
  tiingoApiKey: string | null;
  /** The User-Agent SEC EDGAR requires, with a contact. Null until set. */
  secUserAgent: string | null;
  /** OpenRouter key for event classification and the thesis. Null means sentiment is unknown. */
  openrouterApiKey: string | null;
  openrouterModel: string;
  /** Bankr LLM Gateway key (needs LLM Gateway enabled and credits). When set, it serves the model calls instead of OpenRouter. */
  bankrApiKey: string | null;
  /** A Bankr model id, with no vendor prefix. */
  bankrModel: string;
  /** Most model calls one agent wallet may cause per UTC day (the thesis notes). Past it, the decision stands without a note. */
  llmDailyPerWallet: number;
  /** Most model calls across every wallet per UTC day, filings included: a ceiling no number of accounts can pass. */
  llmDailyTotal: number;
  /** Least time between two Run now presses on one wallet. */
  runCooldownMs: number;
  /** Signs the login cookie. Null until set; routes that need it refuse to run without it. */
  sessionSecret: string | null;
  /** Base Sepolia only: how far, in bps, the testnet pool price swings around mainnet's. Always 0 on mainnet. See lib/testnetDemo.ts. */
  testnetDemoSwingBps: number;
};

/**
 * The ERC-8021 data suffix for a Builder Code like `bc_f1n8xtdo`, or null when none is set.
 * `BUILDER_CODE` is the normal setting. `BUILDER_CODE_SUFFIX` (raw hex) overrides it, and is used only
 * when it decodes as an ERC-8021 suffix, so a malformed value is never appended to calldata.
 */
export function builderSuffix(code?: string, rawSuffix?: string): string | null {
  const raw = rawSuffix?.trim();
  if (raw && /^0x([0-9a-fA-F]{2})+$/.test(raw)) {
    try {
      if (Attribution.fromData(`0x${"00".repeat(4)}${raw.slice(2)}`)?.codes?.length) return raw.toLowerCase();
    } catch {
      // Not a valid suffix. Fall through to the code.
    }
  }
  const name = code?.trim();
  if (!name || !/^[A-Za-z0-9_-]{1,32}$/.test(name)) return null;
  return Attribution.toDataSuffix({ codes: [name] });
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const watchlist = (env.WATCHLIST ?? "NVDAc,TSLAc,AAPLc")
    .split(",")
    .map((symbol) => symbol.trim())
    .filter(Boolean);

  const network: NetworkId = env.NETWORK === "base-sepolia" ? "base-sepolia" : "base";
  const builderCodeSuffix = builderSuffix(env.BUILDER_CODE, env.BUILDER_CODE_SUFFIX);

  return {
    network,
    rpcUrl: env.BASE_RPC_URL ?? "https://mainnet.base.org",
    walletRpcUrl:
      env.WALLET_RPC_URL ??
      (network === "base-sepolia" ? "https://sepolia.base.org" : (env.BASE_RPC_URL ?? "https://mainnet.base.org")),
    maxSlippageBps: numberFrom(env.MAX_SLIPPAGE_BPS, 100),
    builderCodeSuffix,
    databasePath: env.DATABASE_PATH ?? "./data/stackr.sqlite",
    watchlist,
    minGapBps: numberFrom(env.MIN_GAP_BPS, 100),
    maxTradeUsd: numberFrom(env.MAX_TRADE_USD, 25),
    maxPositionUsd: numberFrom(env.MAX_POSITION_USD, 100),
    tickMs: numberFrom(env.TICK_MS, 300_000),
    researchSymbols: (env.RESEARCH_SYMBOLS ?? "NVDAc")
      .split(",")
      .map((symbol) => symbol.trim())
      .filter(Boolean),
    tiingoApiKey: env.TIINGO_API_KEY?.trim() || null,
    secUserAgent: env.SEC_USER_AGENT?.trim() || null,
    openrouterApiKey: env.OPENROUTER_API_KEY?.trim() || null,
    openrouterModel: env.OPENROUTER_MODEL?.trim() || "anthropic/claude-haiku-5.5",
    bankrApiKey: env.BANKR_API_KEY?.trim() || null,
    bankrModel: env.BANKR_LLM_MODEL?.trim() || "claude-haiku-5.5",
    llmDailyPerWallet: numberFrom(env.LLM_DAILY_PER_WALLET, 20),
    llmDailyTotal: numberFrom(env.LLM_DAILY_TOTAL, 300),
    runCooldownMs: numberFrom(env.RUN_COOLDOWN_MS, 60_000),
    sessionSecret: env.SESSION_SECRET || null,
    testnetDemoSwingBps: demoSwingFrom(network, env.TESTNET_DEMO_SWING_BPS),
  };
}

function numberFrom(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}
