import { readBalances, publicClientFor } from "./balances";
import { GuardRefusal, sendGuarded } from "./cdp";
import type { Config } from "./config";
import { isWalletPaused } from "./db";
import { networkInfo } from "./network";
import type { RunDeps } from "./runAgent";
import { isStopping } from "./shutdown";
import { SwapRefusal } from "./swap";

/** The real chain client, balances, and signer. Kept apart from `runAgent` so tests can swap them out. */
export function realRunDeps(config: Config): RunDeps {
  const info = networkInfo(config);
  const client = publicClientFor(info);
  return {
    config,
    info,
    client,
    balances: (wallet) => readBalances(info, wallet, client),
    send: async (wallet, tx, context) => {
      // Read from the database at every signing, inside the wallet lock, so a pause made mid-run stops the next trade.
      if (isWalletPaused(config.databasePath, wallet.id)) {
        throw new SwapRefusal("Paused by the owner, so nothing was sent.");
      }
      // Set on SIGTERM in this process: a trade already sent still records its receipt, no new one starts.
      if (isStopping()) {
        throw new SwapRefusal("The worker is shutting down, so nothing was sent. The next start runs it again.");
      }
      try {
        return await sendGuarded(wallet.cdpName, info.id, tx, context);
      } catch (error) {
        // A guard refusal is a reason to log, not a crash.
        if (error instanceof GuardRefusal) throw new SwapRefusal(`Guard refused: ${error.message}`);
        throw error;
      }
    },
  };
}
