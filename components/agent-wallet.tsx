"use client";

import { useCallback, useEffect, useState } from "react";
import { AgentThinking } from "@/components/agent-thinking";
import { Allocation } from "@/components/allocation";
import { useSession } from "@/components/session";
import { AgentHistory, profitOf, useTreasury, type TreasuryView } from "@/components/treasury";
import { announceChange } from "@/components/wallet-events";
import { WithdrawPanel } from "@/components/withdraw";
import { SUGGESTED_GAS_ETH } from "@/lib/fund";
import { formatPercent, formatUsd, truncateAddress, txUrl } from "@/lib/format";

type Balances = {
  address: string;
  network: string;
  paused: boolean;
  eth: { raw: string; ui: string };
  usdc: { raw: string; ui: string };
  tokens: { symbol: string; raw: string; ui: string; shares: string | null }[];
};

export type WalletView =
  | { state: "loading" }
  | { state: "none" }
  | { state: "wallet"; wallet: Balances }
  /** `paused` is known when the wallet exists but its balances could not be read. */
  | { state: "error"; message: string; paused?: boolean };

/** Where an agent is on the way to its first run. Only `ready` shows Run. */
export type WalletStep = "loading" | "error" | "create" | "fund" | "gas" | "paused" | "ready";

const NETWORK_LABEL: Record<string, string> = { base: "Base", "base-sepolia": "Base Sepolia (test network)" };
/** Same floor the agent checks before a swap (MIN_GAS_WEI): 0.00005 ETH. */
const MIN_GAS_ETH = 0.00005;

async function readError(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: string } | null;
  return body?.error ?? "Something went wrong. Try again.";
}

function isZero(ui: string): boolean {
  return Number(ui.replace(/,/g, "")) === 0;
}

/** A balance for reading: thousands separated, at most `digits` decimals, no trailing zeros. */
export function formatHolding(ui: string, digits = 6): string {
  const value = Number(ui.replace(/,/g, ""));
  if (!Number.isFinite(value)) return ui;
  if (value > 0 && value < 10 ** -digits) return `< ${(10 ** -digits).toFixed(digits)}`;
  return value.toLocaleString("en-US", { maximumFractionDigits: digits });
}

export { WALLET_CHANGED } from "@/components/wallet-events";

function isEmpty(wallet: Balances): boolean {
  return isZero(wallet.usdc.ui) && wallet.tokens.every((token) => isZero(token.ui));
}

function lowGas(wallet: Balances): boolean {
  return Number(wallet.eth.ui.replace(/,/g, "")) < MIN_GAS_ETH;
}

export function walletStep(view: WalletView): WalletStep {
  if (view.state === "loading") return "loading";
  if (view.state === "error") return view.paused ? "paused" : "error";
  if (view.state === "none") return "create";
  const { wallet } = view;
  if (isEmpty(wallet)) return "fund";
  if (lowGas(wallet)) return "gas";
  if (wallet.paused) return "paused";
  return "ready";
}

/**
 * One agent wallet's address and balances. Reads only while `enabled`. With `poll`, it rereads every
 * 15 seconds while the wallet still waits for money, so Run appears once a deposit lands, and every
 * minute after that, so the balances follow the agent's trades.
 */
export function useAgentWallet(agent: "gap" | "research", enabled: boolean, poll = false) {
  const [view, setView] = useState<WalletView>({ state: "loading" });
  const [checkedAt, setCheckedAt] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/wallets/${agent}`, { cache: "no-store" });
      if (response.status === 404) return setView({ state: "none" });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string; paused?: unknown } | null;
        return setView({
          state: "error",
          message: body?.error ?? "Something went wrong. Try again.",
          paused: typeof body?.paused === "boolean" ? body.paused : undefined,
        });
      }
      setView({ state: "wallet", wallet: (await response.json()) as Balances });
      setCheckedAt(Date.now());
    } catch {
      setView({ state: "error", message: "Could not reach the server." });
    }
  }, [agent]);

  useEffect(() => {
    if (enabled) void load();
  }, [enabled, load]);

  const step = walletStep(view);
  useEffect(() => {
    if (!enabled || !poll || step === "loading" || step === "create") return;
    // Fast while waiting for a deposit; slower once trading, so balances follow the worker's trades.
    const waiting = step === "fund" || step === "gas";
    const timer = setInterval(() => void load(), waiting ? 15_000 : 60_000);
    return () => clearInterval(timer);
  }, [enabled, poll, step, load]);

  return { view, step, load, checkedAt };
}

function StepMark({ done, n }: { done: boolean; n: number }) {
  return (
    <span className={`step-mark${done ? " step-done" : ""}`} aria-hidden="true">
      {done ? "✓" : n}
    </span>
  );
}

/** Total value and the profit on what the owner put in, from the treasury figures and nothing else. */
function Figures({ treasury }: { treasury: TreasuryView }) {
  if (treasury.state !== "ready") {
    return (
      <div className="figures">
        <p className="figure-label">Total value</p>
        <p className="figure-value num soft">{treasury.state === "error" ? "Not shown" : "…"}</p>
        {treasury.state === "error" ? <p className="soft">{treasury.message}</p> : null}
      </div>
    );
  }
  const { summary } = treasury.data;
  const value = summary.valueNow;
  const result = profitOf(summary);
  const profit = result?.amount ?? null;
  const pct = result?.pct ?? null;
  const tone = profit === null || Math.abs(profit) < 0.005 ? "flat" : profit > 0 ? "up" : "down";
  const signed = (n: number) => `${n > 0 ? "+" : ""}${formatUsd(n)}`;

  return (
    <div className="figures">
      <p className="figure-label">Total value</p>
      <p className="figure-value num">{formatUsd(value) ?? "Not shown"}</p>
      {profit !== null ? (
        <p className={`figure-profit figure-${tone}`}>
          <span className="num">
            {tone === "up" ? "▲ " : tone === "down" ? "▼ " : ""}
            {signed(profit)}
            {pct !== null ? ` (${pct > 0 ? "+" : ""}${formatPercent(pct)})` : ""}
          </span>{" "}
          <span className="soft">
            {tone === "up" ? "profit" : tone === "down" ? "loss" : "even"} on {formatUsd(summary.deposited)} you put in
          </span>
        </p>
      ) : (
        <p className="soft">
          {!summary.depositsPriced
            ? "Profit is not shown: a stock sent in has no logged price for that day."
            : summary.deposited === 0
              ? summary.valueNow
                ? "Nothing you put in is recorded yet, so a rise in value isn't counted as profit."
                : "Profit shows once a deposit is recorded."
              : "Profit is not shown: a stock it holds has no published price yet."}
        </p>
      )}
      {summary.vsHold !== null && summary.deposited > 0 ? (
        <p className="figure-sub soft num">
          vs. just holding the same stocks: {signed(summary.vsHold)}
        </p>
      ) : null}
    </div>
  );
}

/** Create, fund, start and stop one agent, see its money and what it thinks. The server holds the keys, and the page says so. */
export function AgentWallet({ agent, tickMs, minGapBps }: { agent: "gap" | "research"; tickMs: number; minGapBps: number }) {
  const { session, balance: ownBalance, chainName, fund, run, runNote, busy: sessionBusy } = useSession();
  const { view, step, load } = useAgentWallet(agent, true, true);
  const { view: treasury } = useTreasury(agent, view.state === "wallet");
  const [notUs, setNotUs] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [usdcInput, setUsdcInput] = useState("");
  const [ethInput, setEthInput] = useState<string | null>(null);
  const [fundStep, setFundStep] = useState<string | null>(null);
  const [fundError, setFundError] = useState<string | null>(null);
  const [fundHashes, setFundHashes] = useState<string[]>([]);
  const [funding, setFunding] = useState(false);
  /** A transfer that was broadcast but not confirmed. Sending again while it is set asks first. */
  const [pendingHash, setPendingHash] = useState<string | null>(null);
  const [confirmResend, setConfirmResend] = useState(false);
  const [panel, setPanel] = useState<"fund" | "withdraw" | null>(null);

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

  async function sendFund(wallet: Balances, gas: string) {
    setFunding(true);
    setFundError(null);
    setFundHashes([]);
    setFundStep("Opening your wallet.");
    try {
      const result = await fund(wallet.address, usdcInput, gas, setFundStep);
      setFundHashes(result.pending ? [...result.hashes, result.pending] : result.hashes);
      setPendingHash(result.pending);
      setConfirmResend(false);
      setFundError(result.error);
      setFundStep(result.error ? null : "Sent. The balance is updated; the deposit list catches up after the next sync.");
      if (result.hashes.length > 0 || result.pending) {
        if (!result.error) {
          setUsdcInput("");
          setEthInput(null);
        }
        await load();
        announceChange(agent);
        // A public RPC can lag the wallet's by a block or two.
        setTimeout(() => void load(), 5_000);
      }
    } finally {
      setFunding(false);
    }
  }

  /** True only when the server confirms the wallet is now in the state asked for. */
  async function setPaused(paused: boolean): Promise<boolean> {
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch(`/api/wallets/${agent}/pause`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paused }),
      });
      if (!response.ok) {
        setMessage(await readError(response));
        return false;
      }
      const body = (await response.json()) as { paused?: unknown; message: string };
      setMessage(body.message);
      await load();
      announceChange(agent);
      return body.paused === paused;
    } catch {
      setMessage("Could not reach the server.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function runNow() {
    await run(agent);
    await load();
    announceChange(agent);
  }

  /** Resume, and only once the server confirms it, check right away. A failed resume runs nothing. */
  async function start() {
    setPanel(null);
    if (await setPaused(false)) await runNow();
  }

  async function afterWithdraw() {
    await load();
    announceChange(agent);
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
    <p className="soft custody">
      Stackr&apos;s server holds this agent wallet, not you. Withdrawals go only to the wallet you signed in with.
    </p>
  );

  if (view.state === "loading") {
    return (
      <section className="control" aria-label="Agent wallet">
        <p className="soft" role="status">
          Looking for your agent wallet.
        </p>
      </section>
    );
  }

  if (view.state === "error") {
    return (
      <section className="control" aria-label="Agent wallet">
        <p role="alert">{view.message}</p>
        <div className="control-actions">
          <button type="button" className="action" onClick={() => void load()}>
            Try again
          </button>
          {view.paused !== undefined ? (
            <button type="button" className="action action-quiet" onClick={() => void setPaused(!view.paused)} disabled={busy}>
              {view.paused ? "Resume trading" : "Stop agent"}
            </button>
          ) : null}
        </div>
        {message ? <p role="status">{message}</p> : null}
      </section>
    );
  }

  if (view.state === "none") {
    return (
      <section className="control" aria-labelledby="setup-heading">
        <h2 id="setup-heading">Set up this agent</h2>
        <ol className="steps">
          <li>
            <StepMark done={false} n={1} />
            <div>
              <h3>Create its wallet</h3>
              {custody}
              <label className="check">
                <input type="checkbox" checked={notUs} onChange={(event) => setNotUs(event.target.checked)} /> I am not a US
                person and I am not acting for one.
              </label>
              <p>
                <button type="button" className="action" onClick={() => void create()} disabled={busy || !notUs}>
                  Create agent wallet
                </button>
              </p>
              {message ? <p role="alert">{message}</p> : null}
            </div>
          </li>
          <li className="step-later">
            <StepMark done={false} n={2} />
            <h3>Fund it from your wallet</h3>
          </li>
          <li className="step-later">
            <StepMark done={false} n={3} />
            <h3>Start the agent</h3>
          </li>
        </ol>
      </section>
    );
  }

  const { wallet } = view;
  const network = NETWORK_LABEL[wallet.network] ?? wallet.network;
  const mainnet = wallet.network === "base";
  const funded = !isEmpty(wallet);
  const needsGas = lowGas(wallet);
  const gas = ethInput ?? (needsGas ? SUGGESTED_GAS_ETH : "");
  const sendsGas = gas.trim() !== "" && Number(gas) !== 0;
  const shownRun = runNote?.agent === agent ? runNote.text : null;
  const owner = session?.address ? truncateAddress(session.address) : "your wallet";
  const networkBadge = mainnet ? (
    <span className="badge badge-warn">Real money on Base</span>
  ) : (
    <span className="badge">{network}</span>
  );

  const fundForm = (
    <>
      <form
        className="fund-form"
        onSubmit={(event) => {
          event.preventDefault();
          // The last transfer may still confirm: the first click only asks, so nobody sends twice by accident.
          if (pendingHash && !confirmResend) {
            setConfirmResend(true);
            return;
          }
          void sendFund(wallet, gas);
        }}
      >
        <div className="field-pair">
          <label>
            USDC to send
            <input
              className="num"
              inputMode="decimal"
              autoComplete="off"
              placeholder="10"
              value={usdcInput}
              onChange={(event) => setUsdcInput(event.target.value)}
              disabled={funding}
            />
          </label>
          <label>
            ETH for gas <span className="soft">(optional, up to 0.01)</span>
            <input
              className="num"
              inputMode="decimal"
              autoComplete="off"
              placeholder="0"
              value={gas}
              onChange={(event) => setEthInput(event.target.value)}
              disabled={funding}
            />
          </label>
        </div>
        <p className="soft">
          Your wallet holds {ownBalance?.text ?? "an unknown amount"}. It will ask you to approve{" "}
          {usdcInput.trim() && sendsGas
            ? "two transfers, the USDC and then the ETH,"
            : sendsGas
              ? "one ETH transfer"
              : "one USDC transfer"}{" "}
          on {chainName} to{" "}
          <code className="num" style={{ overflowWrap: "anywhere" }}>
            {wallet.address}
          </code>
          .{mainnet ? <strong> This is real money on Base.</strong> : " Test tokens only, no real money."}
        </p>
        <p className="sheet-actions">
          <button type="submit" className="action" disabled={funding || busy || (!usdcInput.trim() && !sendsGas)}>
            {funding ? "Sending…" : confirmResend ? "Send again anyway" : funded ? "Add funds" : "Fund agent"}
          </button>
          {confirmResend ? (
            <button type="button" className="text-button" onClick={() => setConfirmResend(false)}>
              Cancel
            </button>
          ) : null}
        </p>
        {confirmResend ? (
          <p role="alert">The last transfer may still confirm. Open its link below and check it first. Send again only if it failed.</p>
        ) : null}
        {fundStep ? <p role="status">{fundStep}</p> : null}
        {fundError ? <p role="alert">{fundError}</p> : null}
        {fundHashes.length > 0 ? (
          <ul className="tx-list">
            {fundHashes.map((hash) => (
              <li key={hash}>
                <a className="num" href={txUrl(hash, wallet.network) ?? "#"} rel="noreferrer" target="_blank">
                  {hash.slice(0, 10)}…
                </a>
              </li>
            ))}
          </ul>
        ) : null}
      </form>
      <details className="soft more">
        <summary>Or send from another wallet</summary>
        <p>
          Deposit address on {network}:{" "}
          <code className="num" style={{ overflowWrap: "anywhere" }}>
            {wallet.address}
          </code>{" "}
          <button type="button" className="text-button" onClick={() => void copy(wallet.address)}>
            {copied ? "Copied" : "Copy"}
          </button>
        </p>
      </details>
    </>
  );

  const withdrawPanel = (
    <WithdrawPanel
      agent={agent}
      wallet={wallet}
      network={wallet.network}
      owner={owner}
      onDone={afterWithdraw}
      onClose={() => setPanel(null)}
      hidden={panel !== "withdraw"}
      positions={treasury.state === "ready" ? treasury.data.positions : []}
      tokens={treasury.state === "ready" ? treasury.data.tokens : []}
      maxTradeUsd={treasury.state === "ready" ? treasury.data.maxTradeUsd : undefined}
    />
  );

  // Nothing in the wallet yet: the guided create → fund → start steps.
  if (!funded) {
    return (
      <section className="control" aria-labelledby="setup-heading">
        <div className="control-top">
          <h2 id="setup-heading">Set up this agent</h2>
          {networkBadge}
        </div>
        <ol className="steps">
          <li>
            <StepMark done n={1} />
            <div>
              <h3>Wallet created</h3>
              {custody}
            </div>
          </li>
          <li>
            <StepMark done={false} n={2} />
            <div>
              <h3>Fund it from your wallet</h3>
              <p className="soft num">
                Holds {formatHolding(wallet.eth.ui)} ETH for gas
                {needsGas ? ` · needs at least ${MIN_GAS_ETH} ETH` : ""}
              </p>
              {fundForm}
            </div>
          </li>
          <li className="step-later">
            <StepMark done={false} n={3} />
            <div>
              <h3>Start the agent</h3>
              <p className="soft">
                Start unlocks once the wallet holds USDC and a little ETH for gas. Nothing trades until you press Start.
              </p>
            </div>
          </li>
        </ol>
        {!isZero(wallet.eth.ui) ? (
          <p>
            <button
              type="button"
              className="text-button"
              onClick={() => setPanel(panel === "withdraw" ? null : "withdraw")}
              disabled={busy || funding}
            >
              Withdraw leftover ETH
            </button>
          </p>
        ) : null}
        {withdrawPanel}
        {message ? <p role="alert">{message}</p> : null}
      </section>
    );
  }

  const running = step === "ready";
  const status = running
    ? { tone: "live", label: sessionBusy ? "Checking now" : "Running" }
    : step === "paused"
      ? { tone: "stopped", label: "Stopped" }
      : { tone: "warn", label: "Needs gas" };
  const minutes = Math.max(1, Math.round(tickMs / 60_000));
  // Keep Add funds open while a send is in flight or its result (a pending hash, an error) still needs reading.
  const fundOpen = needsGas || funding || fundError !== null || fundHashes.length > 0;
  const showFund = panel === "fund" || fundOpen;
  const canWithdraw = !running;

  return (
    <>
      <section className={`control control-${status.tone}`} aria-labelledby="control-heading">
        <h2 id="control-heading" className="visually-hidden">
          Agent controls
        </h2>
        <div className="control-top">
          <span className={`status status-${status.tone}`} role="status">
            <span className="dot" aria-hidden="true" />
            {status.label}
          </span>
          {networkBadge}
          <button type="button" className="text-button control-refresh" onClick={() => void load()} disabled={busy}>
            Refresh
          </button>
        </div>

        <div className="control-body">
          <Figures treasury={treasury} />
          <div className="control-actions">
            {running ? (
              <>
                <button type="button" className="action action-big action-quiet" onClick={() => void setPaused(true)} disabled={busy}>
                  <span className="stop-mark" aria-hidden="true" />
                  Stop agent
                </button>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => void runNow()}
                  disabled={sessionBusy || busy || funding}
                  aria-busy={sessionBusy}
                >
                  {sessionBusy ? "Checking…" : "Check now"}
                </button>
              </>
            ) : step === "paused" ? (
              <button
                type="button"
                className="action action-big"
                onClick={() => void start()}
                disabled={sessionBusy || busy || funding}
                aria-busy={busy || sessionBusy}
              >
                <span className="play-mark" aria-hidden="true" />
                {busy ? "Starting…" : sessionBusy ? "Checking…" : "Start agent"}
              </button>
            ) : (
              <button type="button" className="action action-big" onClick={() => setPanel("fund")}>
                Add ETH for gas
              </button>
            )}
            <div className="control-secondary">
              <button
                type="button"
                className="tool-button"
                aria-expanded={showFund}
                onClick={() => setPanel(panel === "fund" ? null : "fund")}
                disabled={fundOpen}
              >
                Add funds
              </button>
              {canWithdraw ? (
                <button
                  type="button"
                  className="tool-button"
                  aria-expanded={panel === "withdraw"}
                  onClick={() => setPanel(panel === "withdraw" ? null : "withdraw")}
                  disabled={busy || funding}
                >
                  Withdraw
                </button>
              ) : null}
            </div>
            {running ? <p className="soft control-hint">Stop the agent to withdraw.</p> : null}
          </div>
        </div>

        <p className="control-line">
          {running ? (
            sessionBusy ? (
              <>Checking the market now. This can take up to a minute when it trades.</>
            ) : (
              <>
                Checks the market about every {minutes} min and trades only when the numbers beat the cost. Stopping takes effect
                before the next trade.
              </>
            )
          ) : step === "paused" ? (
            <>It will not trade until you start it. Starting begins a new session and checks right away.</>
          ) : (
            <>It needs at least {MIN_GAS_ETH} ETH to pay for a trade. Add a little below.</>
          )}
        </p>
        {shownRun && !sessionBusy ? (
          <p className="control-result" role="status">
            <span className="soft">Last check you started:</span> {shownRun}
          </p>
        ) : null}
        {message ? <p role="status">{message}</p> : null}

        {showFund ? (
          <div className="sheet">
            <div className="sheet-head">
              <h3>Add funds</h3>
              {!fundOpen ? (
                <button type="button" className="text-button" onClick={() => setPanel(null)}>
                  Close
                </button>
              ) : null}
            </div>
            {fundForm}
          </div>
        ) : null}
        {withdrawPanel}
        {custody}
      </section>

      <Allocation treasury={treasury} eth={wallet.eth.ui} lowGas={needsGas} minGasEth={MIN_GAS_ETH} />

      <AgentThinking agent={agent} minGapBps={minGapBps} tickMs={tickMs} running={running} checking={sessionBusy} />

      <AgentHistory agent={agent} treasury={treasury} />
    </>
  );
}
