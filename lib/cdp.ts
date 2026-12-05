import { createHash } from "node:crypto";
import { CdpClient } from "@coinbase/cdp-sdk";
import { getAddress, type Address, type Hex } from "viem";
import type { NetworkId } from "./config";
import { checkTx, type GuardContext, type GuardTx } from "./guard";
import type { AgentId } from "./types";

/**
 * The only module that talks to Coinbase's wallet SDK. A test fails if any other file imports it.
 * Signing has one entry point, `sendGuarded`, and it runs the guard first.
 */

export class GuardRefusal extends Error {}

let client: CdpClient | null = null;

function cdp(): CdpClient {
  for (const key of ["CDP_API_KEY_ID", "CDP_API_KEY_SECRET", "CDP_WALLET_SECRET"]) {
    if (!process.env[key]) throw new Error(`${key} is not set on this server.`);
  }
  client ??= new CdpClient();
  return client;
}

/** CDP account names allow 2 to 36 letters, digits, and hyphens. A hash keeps the owner's address out of them. */
export function cdpName(owner: string, agent: AgentId, network: NetworkId): string {
  const digest = createHash("sha256").update(`${owner.toLowerCase()}|${network}|${agent}`).digest("hex");
  return `sx-${agent}-${digest.slice(0, 24)}`;
}

/** Creates the wallet at Coinbase on first use, finds it again after that. Returns only the address. */
export async function getOrCreateAgentAccount(name: string): Promise<Address> {
  const account = await cdp().evm.getOrCreateAccount({ name });
  return getAddress(account.address);
}

/**
 * Signs and sends one transaction from the named wallet, but only if the guard allows it.
 * Throws `GuardRefusal` before any signing request is made.
 */
export async function sendGuarded(
  name: string,
  network: NetworkId,
  tx: GuardTx,
  context: GuardContext,
): Promise<Hex> {
  const verdict = checkTx(tx, context);
  if (!verdict.ok) throw new GuardRefusal(verdict.reason);

  const account = await cdp().evm.getOrCreateAccount({ name });
  // The wallet the guard judged must be the wallet that signs.
  if (getAddress(account.address) !== getAddress(context.agentWallet)) {
    throw new GuardRefusal("The wallet that would sign is not the agent wallet this request was checked for.");
  }
  const { transactionHash } = await account.sendTransaction({
    network,
    transaction: { to: tx.to, data: tx.data, value: tx.value },
  });
  return transactionHash;
}
