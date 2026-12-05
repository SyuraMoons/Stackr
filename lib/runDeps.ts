import { readBalances, publicClientFor } from "./balances";
import { GuardRefusal, sendGuarded } from "./cdp";
import type { Config } from "./config";
import { networkInfo } from "./network";
import type { RunDeps } from "./runAgent";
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
