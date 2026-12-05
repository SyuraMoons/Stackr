export type Config = {
  rpcUrl: string;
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

  return {
    rpcUrl: env.BASE_RPC_URL ?? "https://mainnet.base.org",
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
