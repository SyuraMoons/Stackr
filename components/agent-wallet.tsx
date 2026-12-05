"use client";

import { useCallback, useEffect, useState } from "react";

type Balances = {
  address: string;
  network: string;
  eth: { ui: string };
  usdc: { ui: string };
  tokens: { symbol: string; ui: string; shares: string | null }[];
};

type View =
  | { state: "loading" }
  | { state: "none" }
  | { state: "wallet"; wallet: Balances }
  | { state: "error"; message: string };

const NETWORK_LABEL: Record<string, string> = { base: "Base", "base-sepolia": "Base Sepolia (test network)" };
const EXPLORER: Record<string, string> = {
  base: "https://basescan.org/tx/",
  "base-sepolia": "https://sepolia.basescan.org/tx/",
};

async function readError(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: string } | null;
  return body?.error ?? "Something went wrong. Try again.";
}

function isZero(ui: string): boolean {
  return Number(ui) === 0;
}

/** Create, fund, and empty one agent's wallet. The server holds the keys, and the page says so first. */
export function AgentWallet({ agent }: { agent: "gap" | "research" }) {
  const [view, setView] = useState<View>({ state: "loading" });
  const [notUs, setNotUs] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [hashes, setHashes] = useState<string[]>([]);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/wallets/${agent}`, { cache: "no-store" });
      if (response.status === 404) return setView({ state: "none" });
      if (!response.ok) return setView({ state: "error", message: await readError(response) });
      setView({ state: "wallet", wallet: (await response.json()) as Balances });
    } catch {
      setView({ state: "error", message: "Could not reach the server." });
    }
  }, [agent]);

  useEffect(() => {
    void load();
  }, [load]);

  async function create() {
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch("/api/wallets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agent, notUsPerson: notUs }),
      });
      if (!response.ok) {
        setMessage(await readError(response));
        return;
      }
      await load();
    } catch {
      setMessage("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  async function withdrawAll(wallet: Balances) {
    setBusy(true);
    setMessage(null);
    setHashes([]);
    const assets = [
      ...(isZero(wallet.usdc.ui) ? [] : ["USDC"]),
      ...wallet.tokens.filter((token) => !isZero(token.ui)).map((token) => token.symbol),
      ...(Number(wallet.eth.ui) > 0.00002 ? ["ETH"] : []),
    ];
    if (assets.length === 0) {
      setMessage("Nothing to withdraw.");
      setBusy(false);
      return;
    }
    const sent: string[] = [];
    try {
      for (const asset of assets) {
        const response = await fetch(`/api/wallets/${agent}/withdraw`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ asset, amount: "all" }),
        });
        if (!response.ok) {
          setMessage(`${asset}: ${await readError(response)}`);
          break;
        }
        sent.push(((await response.json()) as { txHash: string }).txHash);
      }
    } catch {
      setMessage("Could not reach the server.");
    } finally {
      setHashes(sent);
      setBusy(false);
      await load();
    }
  }

  async function copy(address: string) {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setMessage("Could not copy. Select the address and copy it.");
    }
  }

  const custody = (
    <p className="soft">
      This agent wallet is held by Stackr&apos;s server, not by you. Withdrawals go only to the wallet you signed in with.
    </p>
  );

  if (view.state === "loading") {
    return (
      <section className="card prompt" aria-label="Agent wallet">
        <p className="soft" role="status">
          Looking for your agent wallet.
        </p>
      </section>
    );
  }

  if (view.state === "error") {
    return (
      <section className="card prompt" aria-label="Agent wallet">
        <p role="alert">{view.message}</p>
        <button type="button" className="action" onClick={() => void load()}>
          Try again
        </button>
      </section>
    );
  }

  if (view.state === "none") {
    return (
      <section className="card prompt" aria-label="Create agent wallet">
        <h2>Create agent wallet</h2>
        {custody}
        <label>
          <input type="checkbox" checked={notUs} onChange={(event) => setNotUs(event.target.checked)} /> I am not a US
          person and I am not acting for one.
        </label>
        <p>
          <button type="button" className="action" onClick={() => void create()} disabled={busy || !notUs}>
            Create agent wallet
          </button>
        </p>
        {message ? (
          <p role="alert">{message}</p>
        ) : null}
      </section>
    );
  }

  const { wallet } = view;
  const network = NETWORK_LABEL[wallet.network] ?? wallet.network;
  const empty = isZero(wallet.usdc.ui) && wallet.tokens.every((token) => isZero(token.ui));
  return (
    <section className="card prompt" aria-label="Agent wallet">
      <h2>Agent wallet</h2>
      {custody}
      <p className="soft">Deposit address on {network}</p>
      <p>
        <code className="num" style={{ overflowWrap: "anywhere" }}>
          {wallet.address}
        </code>{" "}
        <button type="button" className="text-button" onClick={() => void copy(wallet.address)}>
          {copied ? "Copied" : "Copy"}
        </button>
      </p>
      {empty ? <p>Send USDC to start. Add a little ETH too, because the wallet pays gas.</p> : null}
      <ul className="num">
        <li>{wallet.usdc.ui} USDC</li>
        {wallet.tokens.map((token) => (
          <li key={token.symbol}>
            {token.shares ?? token.ui} {token.symbol}
          </li>
        ))}
        <li>{wallet.eth.ui} ETH (gas)</li>
      </ul>
      <p>
        <button type="button" className="action" onClick={() => void withdrawAll(wallet)} disabled={busy}>
          Withdraw everything to my wallet
        </button>{" "}
        <button type="button" className="text-button" onClick={() => void load()} disabled={busy}>
          Refresh
        </button>
      </p>
      {message ? <p role="alert">{message}</p> : null}
      {hashes.length > 0 ? (
        <ul>
          {hashes.map((hash) => (
            <li key={hash}>
              <a className="num" href={`${EXPLORER[wallet.network] ?? EXPLORER.base}${hash}`} rel="noreferrer" target="_blank">
                {hash.slice(0, 10)}…
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
