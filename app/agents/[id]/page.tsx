import type { Metadata } from "next";
import { AgentWallet } from "@/components/agent-wallet";
import { AgentHeading, UnknownAgent } from "@/components/record";
import { RunButton } from "@/components/run-button";
import { RequireSession } from "@/components/session";
import { findAgent } from "@/lib/agents";
import { loadConfig } from "@/lib/config";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{ id: string }>;
};

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const agent = findAgent((await params).id);
  return { title: `${agent?.name ?? "Agent"} · Stackr` };
}

export default async function AgentPage({ params }: PageProps) {
  const id = (await params).id;
  const agent = findAgent(id);

  if (!agent) {
    return (
      <main>
        <UnknownAgent id={id} />
      </main>
    );
  }

  return (
    <main>
      <AgentHeading agent={agent} />
      {/* A runnable agent's Start and Stop sit in its control card, after the create and fund steps. */}
      {agent.runnable ? null : (
        <div className="page-actions">
          <RunButton agent={agent.id} runnable={agent.runnable} />
        </div>
      )}
      <RequireSession>
        {agent.runnable ? (
          <div className="agent-stack">
            <AgentWallet agent={agent.id} tickMs={loadConfig().tickMs} minGapBps={loadConfig().minGapBps} />
          </div>
        ) : null}
      </RequireSession>
    </main>
  );
}
