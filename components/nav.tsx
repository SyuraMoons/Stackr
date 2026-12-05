"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { truncateAddress } from "@/lib/format";
import { useSession } from "@/components/session";

type NavLink = { href: string; label: string; match: (path: string) => boolean };

const LINKS: NavLink[] = [
  { href: "/", label: "Dashboard", match: (path) => path === "/" },
  { href: "/#agents", label: "Agents", match: (path) => path.startsWith("/agents") },
  { href: "/#markets", label: "Markets", match: (path) => path.startsWith("/stocks") },
];

export function NavBar({ poolUnwired }: { poolUnwired: boolean }) {
  const pathname = usePathname() ?? "/";
  const [open, setOpen] = useState(false);

  return (
    <header className="nav">
      <div className="nav-inner">
        <Link href="/" className="brand" onClick={() => setOpen(false)}>
          Stackr
        </Link>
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
        </nav>
        <WalletButton />
        <button
          type="button"
          className="nav-toggle"
          aria-expanded={open}
          aria-controls="main-nav"
          onClick={() => setOpen((value) => !value)}
        >
          {open ? "Close" : "Menu"}
        </button>
      </div>
    </header>
  );
}

function StatusChips({ poolUnwired }: { poolUnwired: boolean }) {
  const { session, wrongChain } = useSession();
  const chainWord = session && wrongChain ? "Wrong network" : "Base";
  return (
    <ul className="chips" aria-label="Status">
      <li className="chip">
        <span className={session && wrongChain ? "dot dot-warn" : "dot dot-ok"} aria-hidden="true" />
        {chainWord}
      </li>
      <li className="chip">
        <span className={poolUnwired ? "dot dot-warn" : "dot dot-ok"} aria-hidden="true" />
        {poolUnwired ? "Pool not wired" : "Pool wired"}
      </li>
    </ul>
  );
}

function WalletButton() {
  const { session, balance, busy, connect, disconnect } = useSession();
  const [open, setOpen] = useState(false);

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
    <div className="wallet">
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
        <span className={balance?.numeric ? "num" : "soft"}>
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
              disconnect();
            }}
          >
            Disconnect
          </button>
        </div>
      ) : null}
    </div>
  );
}
