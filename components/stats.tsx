"use client";

import { useEffect, useState } from "react";
import { countdown } from "@/lib/format";

/** "Next check in m:ss", kept current. The worker checks every `tickMs` after its last check. */
export function NextCheck({ lastIso, tickMs }: { lastIso: string | null; tickMs: number }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  if (!lastIso) return <>No check yet</>;
  const left = now === null ? null : countdown(lastIso, tickMs, now);
  return <span className="num">{left ? `Next check in ${left}` : "Next check due"}</span>;
}
