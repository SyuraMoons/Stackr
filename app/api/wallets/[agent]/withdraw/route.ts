import { randomUUID } from "node:crypto";
import { encodeFunctionData, erc20Abi, getAddress, parseUnits, type Address } from "viem";
import { publicClientFor, readBalances } from "@/lib/balances";
import { GuardRefusal, sendGuarded } from "@/lib/cdp";
import { loadConfig } from "@/lib/config";
import { insertLedgerEntry, tryLockWallet, unlockWallet } from "@/lib/db";
import type { GuardTx } from "@/lib/guard";
import { guardContextFor } from "@/lib/guardContext";
import { findToken, USDC_DECIMALS } from "@/lib/network";
import { isResponse, jsonError, jsonOk, parseAgent, routeContext, walletOr404 } from "@/lib/walletRoute";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ agent: string }> };

/** Left in the wallet when "all" ETH is withdrawn, so the send itself can pay gas. */
const ETH_GAS_RESERVE = 20_000_000_000_000n;

/** The wallet lock is shared with the worker and the Run route, which are other processes. */
const LOCK_TTL_MS = 2 * 60 * 1000;

function needsGas(agentWallet: Address): string {
  return `This agent wallet has too little ETH to pay gas. Send about 0.0001 ETH on Base to ${agentWallet}, then withdraw again. Nothing was sent.`;
}

/**
 * Sends one asset out of an agent wallet to the signed-in owner. The destination is never read from
 * the request: it is the session address, and the guard refuses anything else.
 */
export async function POST(request: Request, { params }: Params) {
  const context = await routeContext(request, true);
  if (isResponse(context)) return context;
  const agent = parseAgent((await params).agent);
  if (!agent) return jsonError(400, "agent must be gap or research.");
  const wallet = walletOr404(context, agent);
  if (isResponse(wallet)) return wallet;

  let body: { asset?: unknown; amount?: unknown };
  try {
    body = await request.json();
  } catch {
    return jsonError(400, "Body must be JSON.");
  }
  if (typeof body.asset !== "string") return jsonError(400, "asset is required.");
  if (body.amount !== "all" && (typeof body.amount !== "string" || !/^\d+(\.\d+)?$/.test(body.amount))) {
    return jsonError(400, 'amount must be "all" or a decimal number.');
  }

  const info = context.network;
  const owner = getAddress(context.owner);
  const agentWallet = getAddress(wallet.address);
  const stock = findToken(info, body.asset);
  const isEth = body.asset === "ETH";
  if (!isEth && body.asset !== "USDC" && !stock) return jsonError(400, "Unknown asset.");

  const holder = `withdraw-${randomUUID()}`;
  if (!tryLockWallet(context.databasePath, wallet.id, holder, LOCK_TTL_MS)) {
    return jsonError(409, "This wallet is busy with a trade or another withdrawal. Try again in a moment.");
  }
  try {
    const balances = await readBalances(info, agentWallet);
    const decimals = isEth ? 18 : stock ? stock.decimals : USDC_DECIMALS;
    const held = BigInt(isEth ? balances.eth.raw : stock ? balances.tokens.find((t) => t.symbol === stock.symbol)!.raw : balances.usdc.raw);

    let amount: bigint;
    if (body.amount === "all") {
      amount = isEth ? (held > ETH_GAS_RESERVE ? held - ETH_GAS_RESERVE : 0n) : held;
    } else {
      try {
        amount = parseUnits(body.amount as string, decimals);
      } catch {
        return jsonError(400, "That amount has too many decimal places.");
      }
    }
    if (amount <= 0n) return jsonError(400, "Nothing to withdraw.");
    if (amount > held) return jsonError(400, "The wallet holds less than that.");
    if (BigInt(balances.eth.raw) === 0n) return jsonError(400, needsGas(agentWallet));

    const tokenAddress: Address | null = isEth ? null : stock ? stock.address : info.usdc;
    const tx: GuardTx = tokenAddress
      ? { to: tokenAddress, data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [owner, amount] }) }
      : { to: owner, value: amount };

    const config = loadConfig();
    const guardContext = guardContextFor({ info, config, owner, agentWallet });

    const client = publicClientFor(info);
    // A token's own policy can refuse a transfer to this address. Look first, so no gas is spent on one that would revert.
    if (stock) {
      try {
        await client.call({ account: agentWallet, to: tx.to, data: tx.data });
      } catch (error) {
        const short = error instanceof Error ? ((error as Error & { shortMessage?: string }).shortMessage ?? error.message.split("\n")[0]) : "unknown";
        return jsonError(400, `${stock.symbol} cannot be sent to your wallet right now: ${short}. Nothing was sent.`);
      }
    }

    const hash = await sendGuarded(wallet.cdpName, info.id, tx, guardContext);

    const receipt = await client.waitForTransactionReceipt({ hash, timeout: 60_000 }).catch(() => null);
    if (!receipt || receipt.status !== "success") {
      return jsonError(502, `The withdrawal was sent but has not confirmed. Check transaction ${hash}.`);
    }

    insertLedgerEntry(context.databasePath, {
      walletId: wallet.id,
      kind: "withdrawal",
      amount,
      token: isEth ? "eth" : tokenAddress,
      txHash: hash,
      recordedAt: new Date().toISOString(),
    });
    return jsonOk({ txHash: hash, asset: body.asset, amount: amount.toString(), to: owner });
  } catch (error) {
    if (error instanceof GuardRefusal) return jsonError(403, error.message);
    // Coinbase refuses before broadcasting, so nothing was sent and nothing moved.
    if (error instanceof Error && /insufficient balance/i.test(error.message)) {
      return jsonError(400, needsGas(agentWallet));
    }
    console.error("withdraw failed", error);
    return jsonError(502, "The withdrawal could not be sent. Nothing was recorded.");
  } finally {
    unlockWallet(context.databasePath, wallet.id, holder);
  }
}
