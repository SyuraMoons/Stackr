"use client";

import Link from "next/link";
import { PositionsTable } from "@/components/allocation";
import { useAgentWallet, type WalletStep } from "@/components/agent-wallet";
import { NEXT_STEP } from "@/components/run-button";
import { useSession } from "@/components/session";
import { profitOf, useTreasury, type TreasuryView } from "@/components/treasury";
import type { AgentDef, AgentId } from "@/lib/agents";
import { formatPercent, formatUsd } from "@/lib/format";

/** One plain sentence per agent, for cards. The agent's page has the full account. */
const TAGLINE: Record<AgentId, string> = {
  gap: "Trades when the pool price drifts from the published price by more than the cost of trading.",
  research: "Scores each company from filings, prices and news, then buys, sells or waits.",
};

/** How each agent decides, for the Agents page. */
const HOW: Record<AgentId, string[]> = {
  gap: [
    "Reads the published price and the Base pool price each check.",
    "Buys below, sells above, only when the gap beats the round-trip cost.",
    "Otherwise skips, and says why.",
  ],
  research: [
    "Scores fundamentals, trend and news sentiment for each company.",
    "Every gate must pass before it trades. A failed gate cannot be overridden.",
    "A model writes the thesis, never the trade.",
  ],
};

const STATUS: Record<WalletStep, { label: string; tone: "live" | "stopped" | "warn" | "idle" }> = {
  loading: { label: "Checking…", tone: "idle" },
  error: { label: "Can't read", tone: "warn" },
  create: { label: "Not set up", tone: "idle" },
  fund: { label: "Needs funds", tone: "warn" },
  gas: { label: "Needs gas", tone: "warn" },
  paused: { label: "Stopped", tone: "stopped" },
  ready: { label: "Running", tone: "live" },
};

type AgentState = { def: AgentDef; step: WalletStep; treasury: TreasuryView };

function signed(value: number): string {
  return `${value > 0 ? "+" : ""}${formatUsd(value)}`;
}

function ProfitLine({ amount, pct }: { amount: number; pct: number | null }) {
  const tone = Math.abs(amount) < 0.005 ? "flat" : amount > 0 ? "up" : "down";
  return (
    <span className={`figure-profit figure-${tone}`}>
      <span className="num">
        {tone === "up" ? "▲ " : tone === "down" ? "▼ " : ""}
        {signed(amount)}
        {pct !== null ? ` (${pct > 0 ? "+" : ""}${formatPercent(pct)})` : ""}
      </span>
    </span>
  );
}

/** Both agents' wallets and treasuries for the signed-in owner, read once and shared by the hero and the cards. */
function useAgents(agents: AgentDef[]): AgentState[] {
  const { session } = useSession();
  const signedIn = Boolean(session);
  const gap = useAgentWallet("gap", signedIn, true);
  const research = useAgentWallet("research", signedIn, true);
  const gapTreasury = useTreasury("gap", signedIn && gap.view.state === "wallet");
  const researchTreasury = useTreasury("research", signedIn && research.view.state === "wallet");
  const by: Record<AgentId, { step: WalletStep; treasury: TreasuryView }> = {
    gap: { step: gap.step, treasury: gap.view.state === "wallet" ? gapTreasury.view : { state: "none" } },
    research: { step: research.step, treasury: research.view.state === "wallet" ? researchTreasury.view : { state: "none" } },
  };
  return agents.map((def) => ({ def, ...by[def.id] }));
}

/** The dashboard hero: money across all agents when signed in, a clear first step when not. */
function Hero({ states }: { states: AgentState[] }) {
  const { session, busy, note, connect } = useSession();

  if (!session) {
    return (
      <section className="control hero" aria-labelledby="hero-heading">
        <h1 id="hero-heading" className="hero-title">
          Let an agent grow your stock treasury.
        </h1>
        <p className="hero-copy">
          Connect a Base wallet, fund an agent, press Start. It trades tokenized stocks from its own wallet, shows its reasoning
          after every check, and you can stop and withdraw at any time.
        </p>
        <div className="control-actions hero-actions">
          <button type="button" className="action action-big" onClick={() => void connect()} disabled={busy} aria-busy={busy}>
            Connect wallet
          </button>
        </div>
        {note ? (
          <p className="soft" role="status">
            {note}
          </p>
        ) : null}
      </section>
    );
  }

  const ready = states.filter((state) => state.treasury.state === "ready");
  const values = ready.map((state) => (state.treasury.state === "ready" ? state.treasury.data.summary : null));
  const total = values.every((summary) => summary?.valueNow !== null)
    ? values.reduce((sum, summary) => sum + (summary?.valueNow ?? 0), 0)
    : null;
  const profits = values.map((summary) => (summary ? profitOf(summary) : null));
  const profit = profits.length > 0 && profits.every((p) => p !== null) ? profits.reduce((sum, p) => sum + (p?.amount ?? 0), 0) : null;
  const deposited = values.reduce((sum, summary) => sum + (summary?.deposited ?? 0), 0);
  const running = states.filter((state) => state.step === "ready").length;
  const loading = states.some((state) => state.step === "loading" || state.treasury.state === "loading");
  const none = states.every((state) => state.step === "create");
  const firstSetup = states.find((state) => state.step !== "ready" && state.step !== "paused" && state.step !== "loading");

  return (
    <section className={`control hero ${running > 0 ? "control-live" : "control-stopped"}`} aria-labelledby="hero-heading">
      <div className="control-top">
        <h1 id="hero-heading" className="hero-kicker">
          Your treasury
        </h1>
        <span className={`status status-${running > 0 ? "live" : "stopped"}`}>
          <span className="dot" aria-hidden="true" />
          {running} of {states.length} running
        </span>
      </div>
      <div className="control-body">
        <div className="figures">
          <p className="figure-label">Total value across your agents</p>
          <p className="figure-value num">
            {none || (ready.length === 0 && !loading) ? "$0.00" : ready.length === 0 ? "…" : (formatUsd(total) ?? "Not shown")}
          </p>
          {profit !== null && deposited > 0 ? (
            <p>
              <ProfitLine amount={profit} pct={profit / deposited} />{" "}
              <span className="soft">on {formatUsd(deposited)} you put in</span>
            </p>
          ) : (
            <p className="soft">{none ? "Set up an agent to start." : "Profit shows once what you put in is recorded and every stock has a price."}</p>
          )}
        </div>
        {firstSetup && firstSetup.step !== "error" ? (
          <div className="control-actions">
            <Link className="action action-big" href={`/agents/${firstSetup.def.id}`}>
              {NEXT_STEP[firstSetup.step as Exclude<WalletStep, "loading">]}
            </Link>
            <p className="soft control-hint">{firstSetup.def.name}</p>
          </div>
        ) : null}
      </div>
    </section>
  );
}

function AgentTile({ state, detailed }: { state: AgentState; detailed: boolean }) {
  const { session } = useSession();
  const { def, step, treasury } = state;
  const status = STATUS[step];
  const summary = treasury.state === "ready" ? treasury.data.summary : null;
  const result = summary ? profitOf(summary) : null;
  const headingId = `tile-${def.id}`;

  return (
    <article className={`agent-tile agent-tile-${status.tone}`} aria-labelledby={headingId}>
      <header className="agent-tile-head">
        <h3 id={headingId}>
          <Link href={`/agents/${def.id}`}>{def.name}</Link>
        </h3>
        {session ? (
          <span className={`status status-${status.tone === "idle" ? "stopped" : status.tone}`}>
            <span className="dot" aria-hidden="true" />
            {status.label}
          </span>
        ) : null}
      </header>
      <p className="soft">{detailed ? def.summary : TAGLINE[def.id]}</p>
      {detailed ? (
        <ul className="how">
          {HOW[def.id].map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : null}
      {summary ? (
        <dl className="tile-figures">
          <div>
            <dt>Value</dt>
            <dd className="num">{formatUsd(summary.valueNow) ?? "Not shown"}</dd>
          </div>
          <div>
            <dt>Profit</dt>
            <dd>{result ? <ProfitLine amount={result.amount} pct={result.pct} /> : <span className="soft">Not yet</span>}</dd>
          </div>
        </dl>
      ) : null}
      <footer className="agent-tile-foot">
        {!session ? (
          <Link className="tool-button" href={`/agents/${def.id}`}>
            Learn more
          </Link>
        ) : step === "loading" ? (
          <span className="soft">Checking wallet…</span>
        ) : (
          <Link className={step === "ready" || step === "paused" ? "tool-button" : "action"} href={`/agents/${def.id}`}>
            {step === "ready" ? "Open · see what it thinks" : step === "paused" ? "Open · start or withdraw" : NEXT_STEP[step]}
          </Link>
        )}
      </footer>
    </article>
  );
}

/** Every stock either agent holds, one table, each row tagged with its agent. Says why it is empty. */
function YourPositions({ states }: { states: AgentState[] }) {
  const { session } = useSession();
  if (!session) return null;
  const ready = states.filter((state) => state.treasury.state === "ready");
  if (ready.length === 0) return null;
  const rows = ready.flatMap((state) =>
    state.treasury.state === "ready" ? state.treasury.data.positions.map((position) => ({ agent: state.def.name, position })) : [],
  );
  const reasons = ready.flatMap((state) =>
    state.treasury.state === "ready" && state.treasury.data.decisions[0]
      ? [`${state.def.name}: ${state.treasury.data.decisions[0].reason}`]
      : [],
  );
  return (
    <section className="panel" aria-labelledby="positions-heading">
      <div className="panel-head">
        <h2 id="positions-heading">Your positions</h2>
        <p className="soft">{rows.length === 0 ? "All in cash right now" : `${rows.length} stock${rows.length === 1 ? "" : "s"} held`}</p>
      </div>
      {rows.length > 0 ? (
        <div className="positions-by-agent">
          {states.map((state) => {
            const mine = rows.filter((row) => row.agent === state.def.name).map((row) => row.position);
            return mine.length > 0 ? (
              <div key={state.def.id}>
                <h3 className="positions-agent">
                  <Link href={`/agents/${state.def.id}`}>{state.def.name}</Link>
                </h3>
                <PositionsTable positions={mine} />
              </div>
            ) : null;
          })}
        </div>
      ) : (
        <>
          <p className="soft">No agent holds a stock yet. Each trade shows up here with its cost and profit.</p>
          {reasons.length > 0 ? (
            <ul className="soft">
              {reasons.map((reason) => (
                <li key={reason}>Last check, {reason}</li>
              ))}
            </ul>
          ) : null}
        </>
      )}
    </section>
  );
}

/** Hero (optional) plus one tile per agent. */
export function MyAgents({ agents, hero = false, detailed = false }: { agents: AgentDef[]; hero?: boolean; detailed?: boolean }) {
  const states = useAgents(agents);
  return (
    <>
      {hero ? <Hero states={states} /> : null}
      {hero ? <YourPositions states={states} /> : null}
      <section className="tiles-section" aria-labelledby="agents-heading">
        <div className="panel-head">
          <h2 id="agents-heading">{detailed ? "Choose an agent" : "Your agents"}</h2>
          {detailed ? null : (
            <Link href="/agents" className="soft">
              How they work →
            </Link>
          )}
        </div>
        <div className="agent-tiles">
          {states.map((state) => (
            <AgentTile key={state.def.id} state={state} detailed={detailed} />
          ))}
        </div>
      </section>
    </>
  );
}
