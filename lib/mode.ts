import type { NetworkId } from "./config";
import { demoSwingFrom } from "./testnetDemo";

/** What the UI says about which network this server runs, and where the other one is. */
export type ModeInfo = {
  network: NetworkId;
  label: "Mainnet" | "Testnet";
  /** One line under the label: what the money is and what the trades are. */
  detail: string;
  switchLabel: string;
  /** The other server's origin. Null when it is not configured, and the switch link is hidden. */
  switchUrl: string | null;
};

/** Local defaults match `npm run dev:both`: mainnet on 3000, Base Sepolia on 3001. Set MAINNET_URL and TESTNET_URL when deployed. */
const LOCAL_MAINNET = "http://127.0.0.1:3000";
const LOCAL_TESTNET = "http://127.0.0.1:3001";

export function modeInfo(network: NetworkId, env: NodeJS.ProcessEnv = process.env): ModeInfo {
  const local = env.NODE_ENV !== "production";
  const url = (value: string | undefined, fallback: string) => value?.trim().replace(/\/+$/, "") || (local ? fallback : null);
  if (network === "base-sepolia") {
    const swing = demoSwingFrom(network, env.TESTNET_DEMO_SWING_BPS);
    const prices =
      swing > 0
        ? `Pool prices follow mainnet's, moved up to ${swing / 100}% either way over each hour so the agents can be seen buying and selling`
        : "Prices are live mainnet prices";
    return {
      network,
      label: "Testnet",
      detail: `Base Sepolia with test USDC. ${prices}; trades fill on a mock router, at any hour.`,
      switchLabel: "Switch to mainnet",
      switchUrl: url(env.MAINNET_URL, LOCAL_MAINNET),
    };
  }
  return {
    network,
    label: "Mainnet",
    detail: "Base with real USDC. Agents trade only during US market hours.",
    switchLabel: "Switch to testnet",
    switchUrl: url(env.TESTNET_URL, LOCAL_TESTNET),
  };
}
