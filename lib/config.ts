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
  tickMs: number;
  /** Signs the login cookie. Null until set; routes that need it refuse to run without it. */
  sessionSecret: string | null;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const watchlist = (env.WATCHLIST ?? "NVDAc,TSLAc,AAPLc")
    .split(",")
    .map((symbol) => symbol.trim())
    .filter(Boolean);

  const network: NetworkId = env.NETWORK === "base-sepolia" ? "base-sepolia" : "base";
  const suffix = env.BUILDER_CODE_SUFFIX?.trim();

  return {
    network,
    rpcUrl: env.BASE_RPC_URL ?? "https://mainnet.base.org",
    walletRpcUrl:
      env.WALLET_RPC_URL ??
      (network === "base-sepolia" ? "https://sepolia.base.org" : (env.BASE_RPC_URL ?? "https://mainnet.base.org")),
    maxSlippageBps: numberFrom(env.MAX_SLIPPAGE_BPS, 100),
    builderCodeSuffix: suffix && /^0x([0-9a-fA-F]{2})+$/.test(suffix) ? suffix.toLowerCase() : null,
    databasePath: env.DATABASE_PATH ?? "./data/stackr.sqlite",
    watchlist,
    minGapBps: numberFrom(env.MIN_GAP_BPS, 100),
    maxTradeUsd: numberFrom(env.MAX_TRADE_USD, 25),
    tickMs: numberFrom(env.TICK_MS, 300_000),
    sessionSecret: env.SESSION_SECRET || null,
  };
}

function numberFrom(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}
