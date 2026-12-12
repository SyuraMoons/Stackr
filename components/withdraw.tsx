"use client";

import { useState } from "react";
import { formatUnits } from "viem";
import { parseAmount } from "@/lib/fund";
import { formatUsd, truncateAddress, txUrl } from "@/lib/format";
import { useSession } from "@/components/session";
import { StockTag } from "@/components/stock-icons";
import type { Position } from "@/lib/positions";

/** The most swaps tried for one stock. A position that needs more stops here and says so. */
const MAX_SWAPS_PER_STOCK = 20;

/** The route keeps this much ETH when ETH is withdrawn as "all", so the send can pay its own gas. Custom ETH is capped the same. */
const ETH_GAS_RESERVE = 20_000_000_000_000n;
/** Same as lib/network, copied so this client file does not pull in the pool reader. */
const STOCK_TOKEN_DECIMALS = 8;
const USDC_DECIMALS = 6;

export type WithdrawBalances = {
  eth: { raw: string; ui: string };
  usdc: { raw: string; ui: string };
  tokens: { symbol: string; raw: string; ui: string; shares: string | null }[];
};

const isStock = (symbol: string) => symbol !== "USDC" && symbol !== "ETH";

type Asset = { symbol: string; label: string; decimals: number; held: bigint; max: bigint; heldText: string };

/** What can leave the wallet, stock tokens and USDC first, ETH last: the token transfers need its gas. */
function assetsOf(wallet: WithdrawBalances): Asset[] {
  const list: Asset[] = [];
  for (const token of wallet.tokens) {
    const held = BigInt(token.raw);
    if (held > 0n) list.push({ symbol: token.symbol, label: token.symbol, decimals: STOCK_TOKEN_DECIMALS, held, max: held, heldText: token.ui });
  }
  const usdc = BigInt(wallet.usdc.raw);
  if (usdc > 0n) list.push({ symbol: "USDC", label: "USDC", decimals: USDC_DECIMALS, held: usdc, max: usdc, heldText: wallet.usdc.ui });
  const eth = BigInt(wallet.eth.raw);
  if (eth > ETH_GAS_RESERVE) {
    const max = eth - ETH_GAS_RESERVE;
    list.push({ symbol: "ETH", label: "ETH (gas)", decimals: 18, held: eth, max, heldText: formatUnits(max, 18) });
  }
  return list;
}

/** Pending without a hash: the request failed in a way that cannot tell whether anything was sent. */
const UNKNOWN = "unknown";

async function readError(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: string } | null;
  return body?.error ?? "Something went wrong. Try again.";
}

/**
 * Sends money from the agent wallet back to the signed-in owner: everything, or chosen amounts.
 * One asset at a time, stopping at the first error. "Everything" sends amount "all", so the server
 * reads the balance at send time. A send that may still confirm puts the next one behind a confirm.
 */
export function WithdrawPanel({
  agent,
  wallet,
  network,
  owner,
  onDone,
  onClose,
  hidden = false,
  positions = [],
  tokens = [],
  maxTradeUsd = 25,
}: {
  agent: "gap" | "research";
  wallet: WithdrawBalances;
  network: string;
  owner: string;
  onDone: () => Promise<void> | void;
  onClose: () => void;
  /** Kept mounted while hidden, so a send that may still confirm keeps its guard after Close. */
  hidden?: boolean;
  /** What the wallet holds and what it is worth, so each stock line says what is coming back. */
  positions?: Position[];
  /** Each stock token's contract. */
  tokens?: { symbol: string; address: string }[];
  /** The most one swap may move, so a sale can say how many swaps it takes. */
  maxTradeUsd?: number;
}) {
  const { addToken } = useSession();
  const [sentStocks, setSentStocks] = useState<string[]>([]);
  const [addNote, setAddNote] = useState<string | null>(null);
  const [mode, setMode] = useState<"all" | "custom">("all");
  const [receive, setReceive] = useState<"tokens" | "usdc">("tokens");
  const [keepGas, setKeepGas] = useState(false);
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const [step, setStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hashes, setHashes] = useState<string[]>([]);
  /** A withdrawal that was sent but has not confirmed. The next one asks first. */
  const [pending, setPending] = useState<string | null>(null);
  const [confirmAgain, setConfirmAgain] = useState(false);

  const assets = assetsOf(wallet);
  const positionOf = (symbol: string) => positions.find((position) => position.symbol === symbol);
  const contractOf = (symbol: string) => tokens.find((token) => token.symbol === symbol)?.address ?? null;
  const stockNote = (symbol: string) => {
    const position = positionOf(symbol);
    const bits = [position ? `about ${position.shares} shares` : null, position && position.value !== null ? `worth about ${formatUsd(position.value)}` : null];
    return bits.filter(Boolean).join(" · ");
  };
  const anyStock = assets.some((asset) => isStock(asset.symbol));
  const asUsdc = mode === "all" && receive === "usdc" && anyStock;
  const stockNames = assets.filter((asset) => isStock(asset.symbol)).map((asset) => asset.symbol).join(", ");
  const saleNote = (symbol: string) => {
    const value = positionOf(symbol)?.value ?? null;
    if (value === null) return "sold at the pool price, in swaps of up to " + formatUsd(maxTradeUsd);
    const swaps = Math.max(1, Math.ceil(value / maxTradeUsd));
    return `sold for about ${formatUsd(value)}, in ${swaps} ${swaps === 1 ? "swap" : "swaps"} of up to ${formatUsd(maxTradeUsd)}`;
  };

  async function send() {
    setError(null);
    let plan: { asset: Asset; amount: string }[];
    if (asUsdc) {
      // Stocks are sold first, so the USDC to send is whatever the wallet holds after the sales.
      const usdc: Asset = { symbol: "USDC", label: "USDC", decimals: USDC_DECIMALS, held: 0n, max: 0n, heldText: "0" };
      plan = [usdc, ...assets.filter((asset) => asset.symbol === "ETH" && !keepGas)].map((asset) => ({ asset, amount: "all" }));
    } else if (mode === "all") {
      plan = assets.filter((asset) => !(keepGas && asset.symbol === "ETH")).map((asset) => ({ asset, amount: "all" }));
    } else {
      plan = [];
      for (const asset of assets) {
        const typed = (amounts[asset.symbol] ?? "").trim();
        const parsed = parseAmount(typed, asset.decimals, {
          label: asset.symbol,
          max: asset.max,
          maxText:
            asset.symbol === "ETH"
              ? `At most ${asset.heldText} ETH: a little stays to pay for this withdrawal. Choose Everything to empty it.`
              : `The wallet holds ${asset.heldText} ${asset.symbol}.`,
          optional: true,
        });
        if (!parsed.ok) return setError(parsed.error);
        // The typed text goes to the server as typed, never through a float.
        if (parsed.units > 0n) plan.push({ asset, amount: typed });
      }
    }
    if (plan.length === 0) return setError(mode === "all" ? "Nothing to withdraw." : "Enter an amount for at least one asset.");

    setSending(true);
    setConfirmAgain(false);
    const sent: string[] = [];
    try {
      if (asUsdc) {
        let soldAny = false;
        for (const stock of assets.filter((asset) => isStock(asset.symbol))) {
          let remaining = stock.held;
          for (let swap = 1; remaining > 0n; swap++) {
            if (swap > MAX_SWAPS_PER_STOCK) {
              setError(`${stock.symbol}: stopped after ${MAX_SWAPS_PER_STOCK} swaps with some still unsold. Nothing was withdrawn. Press Withdraw again to continue selling.`);
              return;
            }
            setStep(`Selling ${stock.symbol}: swap ${swap}.`);
            const response = await fetch(`/api/wallets/${agent}/cash-out`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ symbol: stock.symbol }),
            });
            if (!response.ok) {
              const message = await readError(response);
              const maybe = response.status === 502 ? message.match(/0x[0-9a-fA-F]{64}/)?.[0] : undefined;
              if (maybe) {
                sent.push(maybe);
                setPending(maybe);
              }
              setError(
                `${stock.symbol}: ${message} Nothing was withdrawn.${soldAny ? " What was already sold stays in the agent wallet as USDC." : ""} You can choose Tokens to withdraw the rest as tokens.`,
              );
              return;
            }
            const done = (await response.json()) as { txHash: string; remaining: string };
            sent.push(done.txHash);
            soldAny = true;
            const left = BigInt(done.remaining);
            // A sale that leaves the balance as it was would loop forever.
            if (left >= remaining) {
              setError(`${stock.symbol}: the sale did not reduce the balance. Nothing was withdrawn.`);
              return;
            }
            remaining = left;
          }
        }
      }
      for (const { asset, amount } of plan) {
        setStep(`Sending ${asset.symbol} to your wallet.`);
        const response = await fetch(`/api/wallets/${agent}/withdraw`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ asset: asset.symbol, amount }),
        });
        if (!response.ok) {
          const message = await readError(response);
          // "Sent but has not confirmed": it may still land, so show it and ask before the next send.
          const maybe = response.status === 502 ? message.match(/0x[0-9a-fA-F]{64}/)?.[0] : undefined;
          if (maybe) {
            sent.push(maybe);
            setPending(maybe);
          }
          setError(`${asset.symbol}: ${message}`);
          break;
        }
        sent.push(((await response.json()) as { txHash: string }).txHash);
        if (isStock(asset.symbol)) setSentStocks((current) => (current.includes(asset.symbol) ? current : [...current, asset.symbol]));
      }
    } catch {
      // The connection can drop after the server has already sent, so the next send asks first here too.
      setPending(UNKNOWN);
      setError("Could not reach the server. The last step may still have gone through: check the agent wallet and your wallet's activity before trying again.");
    } finally {
      // Append, so a link marked not confirmed stays visible after "Withdraw again anyway".
      setHashes((current) => [...current, ...sent.filter((hash) => !current.includes(hash))]);
      setStep(null);
      setSending(false);
      setAmounts({});
      await onDone();
    }
  }

  return (
    <form
      className="sheet"
      aria-label="Withdraw"
      hidden={hidden}
      onSubmit={(event) => {
        event.preventDefault();
        if (pending && !confirmAgain) {
          setConfirmAgain(true);
          return;
        }
        if (confirmAgain) setPending(null);
        void send();
      }}
    >
      <div className="sheet-head">
        <h3>Withdraw</h3>
        <button type="button" className="text-button" onClick={onClose} disabled={sending}>
          Close
        </button>
      </div>

      {assets.length === 0 ? (
        <p className="soft">Nothing to withdraw.</p>
      ) : (
        <>
          <div className="segmented" role="radiogroup" aria-label="How much">
            <label className={mode === "all" ? "seg-on" : ""}>
              <input type="radio" name={`withdraw-${agent}`} checked={mode === "all"} onChange={() => setMode("all")} disabled={sending} />
              Everything
            </label>
            <label className={mode === "custom" ? "seg-on" : ""}>
              <input type="radio" name={`withdraw-${agent}`} checked={mode === "custom"} onChange={() => setMode("custom")} disabled={sending} />
              Choose amounts
            </label>
          </div>

          {mode === "all" && anyStock ? (
            <div className="segmented" role="radiogroup" aria-label="Stocks come back as">
              <label className={receive === "tokens" ? "seg-on" : ""}>
                <input type="radio" name={`receive-${agent}`} checked={receive === "tokens"} onChange={() => setReceive("tokens")} disabled={sending} />
                Stocks as tokens
              </label>
              <label className={receive === "usdc" ? "seg-on" : ""}>
                <input type="radio" name={`receive-${agent}`} checked={receive === "usdc"} onChange={() => setReceive("usdc")} disabled={sending} />
                All as USDC
              </label>
            </div>
          ) : null}

          {mode === "all" ? (
            <>
              <ul className="sheet-list">
                {assets
                  .filter((asset) => !(keepGas && asset.symbol === "ETH"))
                  .map((asset) => (
                    <li key={asset.symbol}>
                      <span>
                        {isStock(asset.symbol) ? <StockTag symbol={asset.symbol} /> : asset.label}
                        {isStock(asset.symbol) ? <span className="soft sheet-sub">{stockNote(asset.symbol)}</span> : null}
                        {isStock(asset.symbol) && asUsdc ? <span className="soft sheet-sub">Will be {saleNote(asset.symbol)}</span> : null}
                        {isStock(asset.symbol) && !asUsdc && contractOf(asset.symbol) ? (
                          <span className="soft sheet-sub">Token contract <span className="num">{truncateAddress(contractOf(asset.symbol) as string)}</span></span>
                        ) : null}
                      </span>
                      <span className="num">{asset.symbol === "ETH" ? `about ${asset.heldText}` : isStock(asset.symbol) ? `${asset.heldText} tokens${asUsdc ? " → USDC" : ""}` : asset.heldText}</span>
                    </li>
                  ))}
              </ul>
              {assets.some((asset) => asset.symbol === "ETH") ? (
                <label className="check">
                  <input type="checkbox" checked={keepGas} onChange={(event) => setKeepGas(event.target.checked)} disabled={sending} />
                  Keep the gas ETH, so the agent can start again later
                </label>
              ) : null}
            </>
          ) : (
            <div className="sheet-fields">
              {assets.map((asset) => (
                <label key={asset.symbol}>
                  <span>
                    {isStock(asset.symbol) ? <StockTag symbol={asset.symbol} /> : asset.label} <span className="soft num">· up to {asset.heldText}{isStock(asset.symbol) ? " tokens" : ""}</span>
                    {isStock(asset.symbol) && stockNote(asset.symbol) ? <span className="soft sheet-sub">{stockNote(asset.symbol)}</span> : null}
                  </span>
                  <span className="field-row">
                    <input
                      className="num"
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder="0"
                      value={amounts[asset.symbol] ?? ""}
                      onChange={(event) => setAmounts((current) => ({ ...current, [asset.symbol]: event.target.value }))}
                      disabled={sending}
                    />
                    <button
                      type="button"
                      className="tool-button"
                      onClick={() => setAmounts((current) => ({ ...current, [asset.symbol]: asset.heldText }))}
                      disabled={sending}
                    >
                      Max
                    </button>
                  </span>
                </label>
              ))}
            </div>
          )}

          {asUsdc ? (
            <p className="soft">
              The agent sells {stockNames} for USDC first, then sends all the USDC to you. A sale cannot be undone, and each swap may get slightly less than the pool price, within the agent's slippage limit. If a sale is refused, nothing is withdrawn and you can choose tokens instead.
            </p>
          ) : anyStock ? (
            <p className="soft">
              {mode === "all"
                ? `Stocks come back as their tokens, not as USDC. Nothing is sold. The agent's shares of ${stockNames} arrive in your wallet as the same tokens.`
                : `Choosing amounts sends stocks as their tokens. Nothing is sold. To get USDC for them, choose Everything, then All as USDC.`}
            </p>
          ) : null}
          <p className="soft">
            Goes only to the wallet you signed in with, <span className="num">{owner}</span>. Each asset is a separate transfer.
          </p>
          <p className="sheet-actions">
            <button type="submit" className="action" disabled={sending}>
              {sending ? "Withdrawing…" : confirmAgain ? "Withdraw again anyway" : asUsdc ? "Sell and withdraw USDC" : "Withdraw to my wallet"}
            </button>
            {confirmAgain ? (
              <button type="button" className="text-button" onClick={() => setConfirmAgain(false)}>
                Cancel
              </button>
            ) : null}
          </p>
        </>
      )}

      {confirmAgain ? (
        <p role="alert">
          {pending === UNKNOWN
            ? "The last withdrawal may have gone out. Check your wallet's activity first. Withdraw again only if nothing arrived."
            : "The last withdrawal may still confirm. Open its link below and check it first. Withdraw again only if it failed."}
        </p>
      ) : null}
      {sentStocks.length > 0 ? (
        <div className="sheet-actions">
          {sentStocks.map((symbol) => {
            const address = contractOf(symbol);
            return address ? (
              <button
                key={symbol}
                type="button"
                className="tool-button"
                onClick={() => void addToken(symbol, address, STOCK_TOKEN_DECIMALS).then(setAddNote)}
              >
                Add {symbol} to my wallet
              </button>
            ) : null;
          })}
        </div>
      ) : null}
      {addNote ? <p role="status">{addNote}</p> : null}
      {step ? <p role="status">{step}</p> : null}
      {error ? <p role="alert">{error}</p> : null}
      {hashes.length > 0 ? (
        <ul className="tx-list">
          {hashes.map((hash) => (
            <li key={hash}>
              <a className="num" href={txUrl(hash, network) ?? "#"} rel="noreferrer" target="_blank">
                {hash.slice(0, 10)}…
              </a>
              {hash === pending ? <span className="soft"> not confirmed yet</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </form>
  );
}
