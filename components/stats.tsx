"use client";

import { useEffect, useState } from "react";
import { useSession } from "@/components/session";
import { countdown, formatTime } from "@/lib/format";

function Tile({ label, value, note, mono = true }: { label: string; value: string; note?: string; mono?: boolean }) {
  return (
    <div className="stat-tile">
      <dt>{label}</dt>
      <dd className={mono ? "num" : undefined}>{value}</dd>
      {note ? <p className="soft">{note}</p> : null}
    </div>
  );
}

function NextTick({ lastIso, tickMs }: { lastIso: string | null; tickMs: number }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  if (!lastIso) return <Tile label="Next tick" value="No tick yet" mono={false} />;
  const left = now === null ? null : countdown(lastIso, tickMs, now);
  return <Tile label="Next tick" value={left ?? "Due"} />;
}

export function StatRow({
  lastIso,
  tickMs,
  decisions,
}: {
  lastIso: string | null;
  tickMs: number;
  decisions: number;
}) {
  const { session, balance } = useSession();
  return (
    <dl className="stat-row" aria-label="Summary">
      <Tile
        label="USDC in wallet"
        value={session ? (balance?.numeric ? balance.text : (balance?.text ?? "No balance")) : "Connect a wallet"}
        mono={Boolean(session && balance?.numeric)}
      />
      <Tile label="Decisions logged" value={String(decisions)} note="Worker log, all wallets" />
      <Tile label="Last tick" value={lastIso ? formatTime(lastIso) : "No tick yet"} mono={Boolean(lastIso)} />
      <NextTick lastIso={lastIso} tickMs={tickMs} />
    </dl>
  );
}
