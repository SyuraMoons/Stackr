import type { Metadata } from "next";
import { AgentWallet } from "@/components/agent-wallet";
import { AgentHeading, UnknownAgent } from "@/components/record";
import { RunButton } from "@/components/run-button";
import { RequireSession } from "@/components/session";
import { Treasury } from "@/components/treasury";
import { findAgent } from "@/lib/agents";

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
      <div className="page-actions">
        <RunButton agent={agent.id} runnable={agent.runnable} />
      </div>
      <RequireSession>
        {agent.runnable ? <AgentWallet agent={agent.id} /> : null}
        {agent.runnable ? <Treasury agent={agent.id} /> : null}
      </RequireSession>
    </main>
  );
}
