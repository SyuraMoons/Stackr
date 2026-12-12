import type { Metadata } from "next";
import { MyAgents } from "@/components/portfolio";
import { Crumbs } from "@/components/record";
import { AGENTS } from "@/lib/agents";

export const metadata: Metadata = { title: "Agents · Stackr" };

export default function AgentsPage() {
  return (
    <main className="page-stack">
      <header className="page-head">
        <Crumbs trail={[{ label: "Dashboard", href: "/dashboard" }, { label: "Agents" }]} />
        <h1>Agents</h1>
        <p className="lede">
          Each agent trades from its own wallet, funded by you. Start it, watch what it thinks, stop it and withdraw whenever you
          like.
        </p>
      </header>
      <MyAgents agents={AGENTS} detailed />
    </main>
  );
}
