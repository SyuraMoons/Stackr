import type { Metadata } from "next";
import Link from "next/link";
import { Reveal } from "@/components/landing/reveal";
import { AGENTS } from "@/lib/agents";
import { loadConfig } from "@/lib/config";
import { latestPerSymbol } from "@/lib/db";
import { decisionWord } from "@/lib/format";
import { modeInfo } from "@/lib/mode";
import type { DecisionRow } from "@/lib/types";
import { StockTag } from "@/components/stock-icons";
import { StackrMark } from "@/components/stackr-mark";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Stackr · Agents that earn a stock treasury" };

const STEPS = [
  { title: "Connect a Base wallet", body: "Sign a message so the session is proven, not just an address in a cookie." },
  { title: "Create the agent's wallet", body: "Each agent gets its own wallet, made once for you. Nothing is pooled with anyone else." },
  { title: "Send it USDC", body: "That is the agent's starting treasury. Add a little ETH too, for gas." },
  { title: "Press Start", body: "Nothing trades before you do. Start and Stop belong to one agent at a time." },
  { title: "Watch, then stop or withdraw", body: "Every decision shows its reason. Withdraw whenever you like, to the wallet you signed in with." },
];

const PROMISES = [
  { title: "One wallet per agent", body: "Your USDC is never mixed with another visitor's, or with the other agent's." },
  { title: "Held by Stackr's server", body: "Stackr's server signs the trades, so Stackr has custody. That is said here, and again before you deposit." },
  { title: "Size-capped trades", body: "The server signs only swaps between USDC and the watched stock tokens, inside a size cap." },
  { title: "Withdraw to you only", body: "A withdrawal goes only to the wallet that signed in." },
  { title: "Refusals are shown", body: "A printed gap is not a profit. Most checks may end in a refusal, and the record says why." },
  { title: "Not for US persons", body: "Tokenized stocks on Base are not offered to US users." },
];

function latestRows(): DecisionRow[] {
  try {
    const config = loadConfig();
    return latestPerSymbol(config.databasePath, config.watchlist);
  } catch {
    return [];
  }
}

export default function LandingPage() {
  const rows = latestRows();
  const mode = modeInfo(loadConfig().network);

  return (
    <div className="lp">
      <section className="lp-hero" aria-labelledby="lp-title">
        <div className="lp-art" aria-hidden="true" />
        <div className="lp-fog" aria-hidden="true" />
        <div className="lp-hero-inner">
          <StackrMark size={72} className="lp-mark" />
          <p className="lp-kicker">Tokenized stocks on Base</p>
          <h1 id="lp-title" className="lp-title">
            Agents that earn a <em>stock treasury.</em>
          </h1>
          <p className="lp-lede">
            Fund an agent with USDC. It trades tokenized stocks from its own wallet, keeps what it earns, and writes down every
            decision with its reason.
          </p>
          <div className="lp-actions">
            <Link href="/agents" className="action action-big">
              Get started
            </Link>
            <a href="#how" className="lp-quiet">
              How it works ↓
            </a>
          </div>
        </div>
      </section>

      <section className="lp-strip" aria-label="Latest decision per stock, from the shared worker log">
        {rows.length === 0 ? (
          <p className="lp-strip-empty">No decisions yet.</p>
        ) : (
          <>
            <p className="lp-strip-label">Shared worker log</p>
            <div className="lp-marquee">
              <ul className="lp-track">
                {[...rows, ...rows].map((row, index) => (
                  <li key={`${row.id}-${index}`} aria-hidden={index >= rows.length ? true : undefined}>
                    <StockTag symbol={row.symbol} /> <strong>{decisionWord(row.kind)}</strong>
                    <span className="soft"> · {row.reason}</span>
                  </li>
                ))}
              </ul>
            </div>
          </>
        )}
      </section>

      <section className="lp-section" aria-labelledby="agents-title">
        <Reveal>
          <p className="lp-kicker">Two ways to earn</p>
          <h2 id="agents-title" className="lp-h2">
            Two agents, two wallets.
          </h2>
        </Reveal>
        <div className="lp-agents">
          {AGENTS.map((agent, index) => (
            <Reveal key={agent.id} delay={index * 120} className="lp-agent">
              <span className="lp-numeral" aria-hidden="true">
                {index === 0 ? "I" : "II"}
              </span>
              <h3>{agent.name}</h3>
              <p className="soft">{agent.summary}</p>
            </Reveal>
          ))}
        </div>
      </section>

      <section id="how" className="lp-section" aria-labelledby="how-title">
        <Reveal>
          <p className="lp-kicker">How to use it</p>
          <h2 id="how-title" className="lp-h2">
            Five steps from wallet to record.
          </h2>
        </Reveal>
        <ol className="lp-steps">
          {STEPS.map((step, index) => (
            <li key={step.title}>
              <Reveal delay={index * 60}>
                <span className="lp-step-n num">{String(index + 1).padStart(2, "0")}</span>
                <h3>{step.title}</h3>
                <p className="soft">{step.body}</p>
              </Reveal>
            </li>
          ))}
        </ol>
      </section>

      <section className="lp-section" aria-labelledby="money-title">
        <Reveal>
          <p className="lp-kicker">Your money, plainly</p>
          <h2 id="money-title" className="lp-h2">
            What you can rely on, and what you can&apos;t.
          </h2>
        </Reveal>
        <ul className="lp-promises">
          {PROMISES.map((item, index) => (
            <li key={item.title}>
              <Reveal delay={(index % 3) * 80}>
                <h3>{item.title}</h3>
                <p className="soft">{item.body}</p>
              </Reveal>
            </li>
          ))}
        </ul>
      </section>

      <section className="lp-cta" aria-labelledby="cta-title">
        <div className="lp-art lp-art-cta" aria-hidden="true" />
        <Reveal className="lp-cta-inner">
          <h2 id="cta-title" className="lp-h2">
            Your agent, your wallet, your record.
          </h2>
          <Link href="/agents" className="action action-big">
            Get started
          </Link>
        </Reveal>
      </section>

      <footer className="lp-footer">
        <StackrMark size={24} />
        <p className="soft">
          {mode.label} · Stackr&apos;s server holds each agent wallet and signs its trades. <Link href="/dashboard">Open the dashboard →</Link>
        </p>
      </footer>
    </div>
  );
}
