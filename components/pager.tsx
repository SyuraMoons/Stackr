"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { onWalletChange } from "@/components/wallet-events";

export type PageMeta = { page: number; pages: number; total: number; pageSize: number };

/** Newest / Newer / x–y of n / Older / Oldest. Renders nothing when everything fits on one page. */
export function Pager({ meta, count, onGo, label }: { meta: PageMeta; count: number; onGo: (page: number) => void; label: string }) {
  if (meta.pages <= 1) return null;
  const first = (meta.page - 1) * meta.pageSize + 1;
  const last = first + count - 1;
  return (
    <nav className="pager" aria-label={label}>
      <button type="button" className="tool-button" onClick={() => onGo(1)} disabled={meta.page === 1}>
        Newest
      </button>
      <button type="button" className="tool-button" onClick={() => onGo(meta.page - 1)} disabled={meta.page === 1}>
        ‹ Newer
      </button>
      <span className="num soft">
        {first}–{last} of {meta.total} · page {meta.page} of {meta.pages}
      </span>
      <button type="button" className="tool-button" onClick={() => onGo(meta.page + 1)} disabled={meta.page === meta.pages}>
        Older ›
      </button>
      <button type="button" className="tool-button" onClick={() => onGo(meta.pages)} disabled={meta.page === meta.pages}>
        Oldest
      </button>
    </nav>
  );
}

type Paged<T> = { state: "loading" } | { state: "ready"; data: T & PageMeta } | { state: "error"; message: string; status?: number };

/**
 * Reads one page at a time from a paged JSON route. Page 1 follows new rows: it rereads every
 * `pollMs` and, when `agents` is given, whenever one of those agents' wallets changes.
 */
export function usePaged<T>(urlFor: (page: number) => string, { pollMs = 60_000, agents = [] as ("gap" | "research")[] } = {}) {
  const [page, setPage] = useState(1);
  const [view, setView] = useState<Paged<T>>({ state: "loading" });
  const box = useRef<HTMLDivElement>(null);
  const url = urlFor(page);
  const agentKey = agents.join(",");

  const load = useCallback(async () => {
    try {
      const response = await fetch(url, { cache: "no-store" });
      const body = (await response.json().catch(() => null)) as (T & PageMeta & { error?: string }) | null;
      if (!response.ok || !body) {
        return setView({ state: "error", message: body?.error ?? "Could not read this list.", status: response.status });
      }
      setView({ state: "ready", data: body });
      if (body.page !== page) setPage(body.page);
    } catch {
      setView({ state: "error", message: "Could not reach the server." });
    }
  }, [url, page]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (page !== 1) return;
    const stops = agentKey ? agentKey.split(",").map((agent) => onWalletChange(agent as "gap" | "research", () => void load())) : [];
    const timer = setInterval(() => void load(), pollMs);
    return () => {
      stops.forEach((stop) => stop());
      clearInterval(timer);
    };
  }, [page, pollMs, agentKey, load]);

  function go(target: number) {
    setPage(target);
    box.current?.scrollTo({ top: 0 });
  }

  return { view, page, go, box, reload: load };
}

/** A list that scrolls inside its own box, so a long history never stretches the page. */
export function ScrollBox({
  boxRef,
  label,
  children,
}: {
  boxRef: React.RefObject<HTMLDivElement | null>;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="history-scroll" ref={boxRef} tabIndex={0} role="region" aria-label={label}>
      {children}
    </div>
  );
}

/** Pages over rows already in hand. For lists the server sends whole. */
export function useLocalPages<T>(rows: T[], pageSize = 20) {
  const [page, setPage] = useState(1);
  const box = useRef<HTMLDivElement>(null);
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const current = Math.min(page, pages);
  const shown = rows.slice((current - 1) * pageSize, current * pageSize);
  const meta: PageMeta = { page: current, pages, total: rows.length, pageSize };
  function go(target: number) {
    setPage(target);
    box.current?.scrollTo({ top: 0 });
  }
  return { shown, meta, go, box };
}
