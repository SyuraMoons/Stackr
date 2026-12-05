"use client";

import { useSession } from "@/components/session";
import type { AgentId } from "@/lib/agents";

export function RunButton({ agent, runnable }: { agent: AgentId; runnable: boolean }) {
  const { session, busy, note, runNote, connect, run } = useSession();
  const shown = session ? (runNote?.agent === agent ? runNote.text : null) : note;

  if (!runnable) {
    return (
      <p className="soft run-note">This agent cannot be run from here.</p>
    );
  }

  return (
    <>
      <button
        type="button"
        className="action"
        disabled={busy}
        aria-busy={busy}
        onClick={() => void (session ? run(agent) : connect())}
      >
        {session ? "Run" : "Connect to run"}
      </button>
      {shown ? (
        <p className="soft run-note" role="status">
          {shown}
        </p>
      ) : null}
    </>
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
