"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { truncateAddress } from "@/lib/format";
import { useSession } from "@/components/session";
import { StackrMark } from "@/components/stackr-mark";
import type { ModeInfo } from "@/lib/mode";

type NavLink = { href: string; label: string; match: (path: string) => boolean };

const LINKS: NavLink[] = [
  { href: "/dashboard", label: "Dashboard", match: (path) => path.startsWith("/dashboard") },
  { href: "/agents", label: "Agents", match: (path) => path.startsWith("/agents") },
  { href: "/markets", label: "Markets", match: (path) => path.startsWith("/markets") || path.startsWith("/stocks") },
];

export function NavBar({ poolUnwired, mode }: { poolUnwired: boolean; mode: ModeInfo }) {
  const pathname = usePathname() ?? "/";
  const [open, setOpen] = useState(false);

  // Close the drawer on navigation and on Escape.
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (pathname === "/") {
    return (
      <header className="nav nav-landing">
        <div className="nav-inner">
          <Link href="/" className="brand">
            <StackrMark size={34} />
            Stackr
          </Link>
          <ModeChip mode={mode} />
          <Link href="/agents" className="action nav-open-app">
            Open app
          </Link>
        </div>
      </header>
    );
  }

  return (
    <header className="nav">
      <div className="nav-inner">
        <Link href="/" className="brand" onClick={() => setOpen(false)}>
          <StackrMark size={30} />
          Stackr
        </Link>
        <ModeSwitch mode={mode} pathname={pathname} />
        <nav id="main-nav" className="nav-links" aria-label="Main" data-open={open}>
          <ul>
            {LINKS.map((link) => {
              const active = link.match(pathname);
              return (
                <li key={link.label}>
                  <Link
                    href={link.href}
                    aria-current={active ? "page" : undefined}
                    onClick={() => setOpen(false)}
                  >
                    {link.label}
                  </Link>
                </li>
              );
            })}
          </ul>
          <StatusChips poolUnwired={poolUnwired} />
          <div className="drawer-mode">
            <ModeChip mode={mode} />
            <ModeLink mode={mode} pathname={pathname} />
          </div>
        </nav>
        <WalletButton />
        <button
          type="button"
          className="nav-toggle"
          aria-expanded={open}
          aria-controls="main-nav"
          aria-label={open ? "Close menu" : "Open menu"}
          onClick={() => setOpen((value) => !value)}
        >
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            {open ? <path d="M4 4l12 12M16 4L4 16" /> : <path d="M3 5h14M3 10h14M3 15h14" />}
          </svg>
        </button>
      </div>
    </header>
  );
}

function ModeChip({ mode }: { mode: ModeInfo }) {
  const testnet = mode.label === "Testnet";
  return (
    <span className={testnet ? "chip mode-chip mode-test" : "chip mode-chip mode-main"} title={mode.detail}>
      <span className={testnet ? "dot dot-warn" : "dot dot-ok"} aria-hidden="true" />
      {mode.label}
    </span>
  );
}

/** Which network this server trades on, and a link to the same page on the other one. On small screens it moves into the menu. */
function ModeSwitch({ mode, pathname }: { mode: ModeInfo; pathname: string }) {
  return (
    <div className="mode-switch">
      <ModeChip mode={mode} />
      <ModeLink mode={mode} pathname={pathname} />
    </div>
  );
}

/**
 * Link to the same page on the other network. The local defaults name 127.0.0.1, which has its own cookies,
 * so on localhost the link keeps the host you are on. That keeps one sign-in (and one sign-out) for both modes.
 */
function ModeLink({ mode, pathname }: { mode: ModeInfo; pathname: string }) {
  const [href, setHref] = useState(mode.switchUrl ? `${mode.switchUrl}${pathname}` : null);
  useEffect(() => {
    if (!mode.switchUrl) return;
    try {
      const target = new URL(mode.switchUrl);
      const local = target.hostname === "127.0.0.1" || target.hostname === "localhost";
      if (local && (window.location.hostname === "127.0.0.1" || window.location.hostname === "localhost")) {
        target.hostname = window.location.hostname;
      }
      setHref(`${target.origin}${pathname}`);
    } catch {
      setHref(`${mode.switchUrl}${pathname}`);
    }
  }, [mode.switchUrl, pathname]);
  if (!href) return null;
  return (
    <a className="mode-link" href={href}>
      {mode.switchLabel}
    </a>
  );
}

function StatusChips({ poolUnwired }: { poolUnwired: boolean }) {
  const { session, wrongChain, chainName } = useSession();
  const chainWord = session && wrongChain ? "Wrong network" : chainName;
  const chainBad = Boolean(session && wrongChain);
  return (
    <ul className="chips" aria-label="Status">
      <li className={chainBad ? "chip" : "chip chip-ok"}>
        <span className={chainBad ? "dot dot-warn" : "dot dot-ok"} aria-hidden="true" />
        {chainWord}
      </li>
      <li className={poolUnwired ? "chip" : "chip chip-ok"}>
        <span className={poolUnwired ? "dot dot-warn" : "dot dot-ok"} aria-hidden="true" />
        {poolUnwired ? "Pool not wired" : "Pool wired"}
      </li>
    </ul>
  );
}

function WalletButton() {
  const { session, balance, busy, connect, disconnect } = useSession();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!session) {
    return (
      <button
        type="button"
        className="action nav-connect"
        onClick={() => void connect()}
        disabled={busy}
        aria-busy={busy}
      >
        Connect wallet
      </button>
    );
  }

  return (
    <div className="wallet" ref={ref}>
      <button
        type="button"
        className="wallet-trigger"
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen((value) => !value)}
      >
        <span className="wallet-address" title={session.address}>
          {truncateAddress(session.address)}
        </span>
        <span className={balance?.numeric ? "num wallet-balance" : "soft wallet-balance"}>
          {balance?.numeric ? balance.text : "No balance"}
        </span>
      </button>
      {open ? (
        <div className="wallet-menu" role="group" aria-label="Wallet">
          <p className="soft">Address</p>
          <p className="wallet-full">{session.address}</p>
          <p className="soft">USDC</p>
          <p className={balance?.numeric ? "num" : "soft"}>{balance?.text}</p>
          <button
            type="button"
            className="text-button"
            onClick={() => {
              setOpen(false);
              void disconnect();
            }}
          >
            Disconnect
          </button>
        </div>
      ) : null}
    </div>
  );
}
