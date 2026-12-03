import { loadConfig } from "../lib/config";
import { insertDecision } from "../lib/db";
import { fetchPublished, readPoolPrice } from "../lib/quotes";
import { decide } from "../lib/rule";

const STALE_MS = 24 * 60 * 60 * 1000;

export async function tick(): Promise<number> {
  const config = loadConfig();
  const recordedAt = new Date().toISOString();
  let wrote = 0;

  for (const symbol of config.watchlist) {
    let published: number | null = null;
    let updatedAt: string | null = null;
    let reasonPrefix = "";

    try {
      const quote = await fetchPublished(symbol);
      published = quote.published;
      updatedAt = quote.updatedAt;
      if (published === null) reasonPrefix = "Coinbase list has no nav_price. ";
    } catch (error) {
      reasonPrefix = `published value request failed: ${error instanceof Error ? error.message : "unknown"}. `;
    }

    const pool = readPoolPrice(symbol);
    const feedFresh = updatedAt !== null && Date.now() - Date.parse(updatedAt) <= STALE_MS;
    const decision = decide({
      published,
      pool,
      feedFresh: published === null ? false : feedFresh,
      minGapBps: config.minGapBps,
    });

    const reason =
      pool === null
        ? `${reasonPrefix}pool price is not wired yet, so this tick cannot trade`.trim()
        : `${reasonPrefix}${decision.reason}`.trim();

    insertDecision(config.databasePath, {
      recordedAt,
      symbol,
      published,
      pool,
      gapBps: decision.gapBps,
      kind: pool === null || published === null ? "refuse" : decision.kind,
      reason,
      txHash: null,
    });
    wrote += 1;
    console.log(`${symbol} ${pool === null || published === null ? "refuse" : decision.kind}: ${reason}`);
  }

  return wrote;
}

const isDirectRun = process.argv[1]?.includes("worker/tick");
if (isDirectRun) {
  tick()
    .then((count) => {
      console.log(`recorded ${count}`);
    })
    .catch((error: unknown) => {
      console.error(error);
      process.exit(1);
    });
}
