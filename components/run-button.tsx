"use client";

import Link from "next/link";
import { useAgentWallet, type WalletStep } from "@/components/agent-wallet";
import { useSession } from "@/components/session";
import type { AgentId } from "@/lib/agents";

/** What the card links to on the agent page: the next setup step, or where to watch and control the agent. */
export const NEXT_STEP: Record<Exclude<WalletStep, "loading">, string> = {
  create: "Set up agent wallet",
  fund: "Fund agent wallet",
  gas: "Add ETH for gas",
  paused: "Stopped · open to start",
  error: "Open agent wallet",
  ready: "Running · see what it thinks",
};

/**
 * The agent card's action. Start, Stop, Check now and the agent's reasoning live on the agent page,
 * so once signed in this is a link there that names the next step.
 */
export function RunButton({ agent, runnable }: { agent: AgentId; runnable: boolean }) {
  const { session, busy, note, connect } = useSession();
  const { step } = useAgentWallet(agent, Boolean(session) && runnable);

  if (!runnable) {
    return (
      <p className="soft run-note">This agent cannot be run from here.</p>
    );
  }

  if (!session) {
    return (
      <>
        <button type="button" className="action" disabled={busy} aria-busy={busy} onClick={() => void connect()}>
          Connect wallet
        </button>
        {note ? (
          <p className="soft run-note" role="status">
            {note}
          </p>
        ) : null}
      </>
    );
  }

  if (step === "loading") {
    return (
      <button type="button" className="action" disabled aria-busy="true">
        Checking wallet…
      </button>
    );
  }

  return (
    <Link className="action" href={`/agents/${agent}`}>
      {NEXT_STEP[step]}
    </Link>
  );
}

/** One-line prompt shown only while no wallet is connected. */
export function ConnectBanner() {
  const { session, busy, note, connect } = useSession();
  if (session) return null;
  return (
    <section className="banner" aria-label="Connect a wallet">
      <p>Connect a Base wallet to create your own agent wallets. Each agent trades from its own funded wallet, and each address keeps its own books.</p>
      <button
        type="button"
        className="action"
        onClick={() => void connect()}
        disabled={busy}
        aria-busy={busy}
      >
        Connect wallet
      </button>
      {note ? (
        <p className="soft" role="status">
          {note}
        </p>
      ) : null}
      <noscript>
        <p className="soft">Connecting a wallet needs JavaScript in this browser.</p>
      </noscript>
    </section>
  );
}
