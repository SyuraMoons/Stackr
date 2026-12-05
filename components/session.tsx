"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { BASE_CHAIN_ID, BASE_USDC, baseChainRequest, isBaseChainId } from "@/lib/base";
import type { AgentId } from "@/lib/agents";
import { formatAmount, truncateAddress } from "@/lib/format";

type Eip1193 = {
  request: (args: { method: string; params?: readonly unknown[] }) => Promise<unknown>;
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
};

export type Session = {
  address: string;
  chainOk: boolean;
  usdc: string | null;
  usdcError: string | null;
};

function ethereumProvider(): Eip1193 | null {
  if (typeof window === "undefined") return null;
  const candidate = (window as Window & { ethereum?: Eip1193 }).ethereum;
  if (!candidate || typeof candidate.request !== "function") return null;
  return candidate;
}

function errorCode(error: unknown): number | null {
  if (typeof error !== "object" || error === null || !("code" in error)) return null;
  const code = (error as { code: unknown }).code;
  if (typeof code === "number") return code;
  if (typeof code === "string" && /^-?\d+$/.test(code)) return Number(code);
  return null;
}

function accountList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

function sameAddress(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

function blankSession(address: string): Session {
  return { address, chainOk: true, usdc: null, usdcError: null };
}

function usdcLine(session: Session): { text: string; numeric: boolean } {
  if (session.usdcError) return { text: session.usdcError, numeric: false };
  if (!session.chainOk) return { text: "Switch this wallet to Base.", numeric: false };
  if (!session.usdc) return { text: "Reading the balance.", numeric: false };
  return { text: `${session.usdc} USDC`, numeric: true };
}

/** Asks the wallet to sign a one-time message. The server checks it and sets the login cookie. */
async function signIn(provider: Eip1193, address: string): Promise<void> {
  const { createSiweMessage } = await import("viem/siwe");
  const nonceResponse = await fetch("/api/auth/nonce", { cache: "no-store" });
  const nonceBody = (await nonceResponse.json().catch(() => null)) as { nonce?: string; error?: string } | null;
  if (!nonceResponse.ok || !nonceBody?.nonce) {
    throw new SignInError(nonceBody?.error ?? "Could not start sign-in.");
  }

  const message = createSiweMessage({
    address: address as `0x${string}`,
    chainId: BASE_CHAIN_ID,
    domain: window.location.host,
    nonce: nonceBody.nonce,
    uri: window.location.origin,
    version: "1",
    statement: "Sign in to Stackr. This does not cost gas or move any funds.",
  });
  const signature = await provider.request({ method: "personal_sign", params: [message, address] });

  const verify = await fetch("/api/auth/verify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message, signature }),
  });
  if (!verify.ok) {
    const body = (await verify.json().catch(() => null)) as { error?: string } | null;
    throw new SignInError(body?.error ?? "Sign-in failed.");
  }
}

class SignInError extends Error {}

async function signOut(): Promise<void> {
  try {
    await fetch("/api/auth/logout", { method: "POST" });
  } catch {
    // The cookie expires on its own. The UI still signs out.
  }
}

async function checksum(address: string): Promise<string> {
  const { getAddress } = await import("viem");
  return getAddress(address);
}

async function readUsdc(provider: Eip1193, account: string): Promise<string> {
  const { createPublicClient, custom, erc20Abi, formatUnits, getAddress } = await import("viem");
  const { base } = await import("viem/chains");
  const client = createPublicClient({
    chain: base,
    transport: custom({
      request: (args) => provider.request(args),
    }),
  });
  const units = await client.readContract({
    address: getAddress(BASE_USDC),
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [getAddress(account)],
  });
  return formatUnits(units, 6);
}

async function ensureBase(provider: Eip1193): Promise<"ok" | "rejected" | "failed"> {
  const current = await provider.request({ method: "eth_chainId" });
  if (isBaseChainId(current)) return "ok";
  try {
    await provider.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: baseChainRequest.chainId }],
    });
    return "ok";
  } catch (error) {
    if (errorCode(error) === 4001) return "rejected";
    if (errorCode(error) !== 4902) return "failed";
  }
  try {
    await provider.request({
      method: "wallet_addEthereumChain",
      params: [baseChainRequest],
    });
    return "ok";
  } catch (error) {
    if (errorCode(error) === 4001) return "rejected";
    return "failed";
  }
}

type RunResponse = {
  error?: string;
  outcomes?: { symbol: string; kind: "buy" | "sell" | "refuse" | "wait"; reason: string; txHash: string | null }[];
};

/** One line for the note under the Run button: what was sent, or why nothing was. */
function summarizeRun(outcomes: NonNullable<RunResponse["outcomes"]>): string {
  if (outcomes.length === 0) return "The agent had nothing to decide.";
  const sent = outcomes.filter((outcome) => outcome.txHash !== null && outcome.kind !== "refuse");
  if (sent.length > 0) {
    return sent.map((outcome) => `${outcome.kind === "buy" ? "Bought" : "Sold"} ${outcome.symbol}, tx ${outcome.txHash}`).join(". ");
  }
  const first = outcomes[0];
  return `No trade. ${first.symbol}: ${first.reason}`;
}

export type SessionValue = {
  session: Session | null;
  balance: { text: string; numeric: boolean } | null;
  busy: boolean;
  note: string | null;
  /** The result of the last Run, and which agent it belongs to, so it shows under that agent only. */
  runNote: { agent: AgentId; text: string } | null;
  /** True when the wallet is on a chain other than Base. */
  wrongChain: boolean;
  connect: () => Promise<void>;
  disconnect: () => void;
  /** Runs this agent once now, on the server, against the signed-in owner's agent wallet. */
  run: (agent: AgentId) => Promise<void>;
};

const SessionContext = createContext<SessionValue | null>(null);

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession needs a SessionProvider.");
  return value;
}

/** Children render only once a wallet is accepted. Otherwise the visitor sees a Connect prompt. */
export function RequireSession({ children }: { children: ReactNode }) {
  const { session, busy, note, connect } = useSession();
  if (session) return <>{children}</>;
  return (
    <section className="card prompt" aria-label="Connect a wallet">
      <h2>Connect a wallet to see this book</h2>
      <p className="soft">
        Each book belongs to one Base address. Connect a wallet and its rows appear here.
      </p>
      <button type="button" className="action" onClick={() => void connect()} disabled={busy}>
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

export function SessionProvider({
  initialAddress,
  children,
}: {
  initialAddress: string | null;
  children: ReactNode;
}) {
  const [session, setSession] = useState<Session | null>(() =>
    initialAddress ? blankSession(initialAddress) : null,
  );
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [runNote, setRunNote] = useState<{ agent: AgentId; text: string } | null>(null);
  const generation = useRef(0);
  const address = session?.address ?? null;

  const applyBalance = useCallback((nextAddress: string, chainOk: boolean) => {
    const ticket = ++generation.current;
    setSession((current) =>
      current && sameAddress(current.address, nextAddress)
        ? { ...current, chainOk, usdc: null, usdcError: null }
        : current,
    );
    if (!chainOk) return;
    const provider = ethereumProvider();
    if (!provider) {
      setSession((current) =>
        current && sameAddress(current.address, nextAddress)
          ? { ...current, usdcError: "No wallet found in this browser." }
          : current,
      );
      return;
    }
    void readUsdc(provider, nextAddress)
      .then((raw) => {
        if (ticket !== generation.current) return;
        const formatted = formatAmount(raw);
        setSession((current) =>
          current && sameAddress(current.address, nextAddress)
            ? {
                ...current,
                chainOk: true,
                usdc: formatted,
                usdcError: formatted ? null : "Could not read the USDC balance.",
              }
            : current,
        );
      })
      .catch(() => {
        if (ticket !== generation.current) return;
        setSession((current) =>
          current && sameAddress(current.address, nextAddress)
            ? { ...current, usdc: null, usdcError: "Could not read the USDC balance." }
            : current,
        );
      });
  }, []);

  const openSession = useCallback(
    (nextAddress: string, chainOk: boolean) => {
      setSession(blankSession(nextAddress));
      applyBalance(nextAddress, chainOk);
    },
    [applyBalance],
  );

  // The server cookie says who is signed in. The wallet only supplies the balance and signatures.
  useEffect(() => {
    const expected = initialAddress;
    if (!expected) return;
    let cancelled = false;

    const notConnected = (message: string) =>
      setSession((current) =>
        current && sameAddress(current.address, expected) ? { ...current, usdc: null, usdcError: message } : current,
      );

    const verify = () => {
      const provider = ethereumProvider();
      if (!provider) {
        notConnected("No wallet found in this browser.");
        return;
      }
      void provider
        .request({ method: "eth_accounts" })
        .then(async (value) => {
          if (cancelled) return;
          const match = accountList(value).find((account) => sameAddress(account, expected));
          if (!match) {
            notConnected("Connect this wallet to read its balance.");
            return;
          }
          const chainId = await provider.request({ method: "eth_chainId" });
          if (cancelled) return;
          applyBalance(expected, isBaseChainId(chainId));
        })
        .catch(() => {
          if (!cancelled) notConnected("Could not reach the wallet.");
        });
    };

    verify();
    window.addEventListener("ethereum#initialized", verify);
    return () => {
      cancelled = true;
      generation.current += 1;
      window.removeEventListener("ethereum#initialized", verify);
    };
  }, [initialAddress, applyBalance]);

  useEffect(() => {
    if (!address) return;
    const provider = ethereumProvider();
    if (!provider?.on) return;

    const onAccounts = (value: unknown) => {
      const accounts = accountList(value);
      if (accounts.length === 0) {
        // The wallet locked or disconnected. The server session stays, but there is no balance to read.
        generation.current += 1;
        setSession((current) =>
          current ? { ...current, usdc: null, usdcError: "Connect this wallet to read its balance." } : current,
        );
        return;
      }
      if (accounts.some((account) => sameAddress(account, address))) {
        const currentProvider = ethereumProvider();
        if (!currentProvider) return;
        void currentProvider
          .request({ method: "eth_chainId" })
          .then((chainId) => applyBalance(address, isBaseChainId(chainId)))
          .catch(() => setNote("Could not read the wallet."));
        return;
      }
      // A different account never inherits this session. Signing in again needs a new signature.
      generation.current += 1;
      setSession(null);
      setNote("The wallet switched accounts. Connect again to sign in.");
      void signOut();
    };

    const onChain = (value: unknown) => {
      applyBalance(address, isBaseChainId(value));
    };

    provider.on("accountsChanged", onAccounts);
    provider.on("chainChanged", onChain);
    return () => {
      provider.removeListener?.("accountsChanged", onAccounts);
      provider.removeListener?.("chainChanged", onChain);
    };
  }, [address, applyBalance]);

  async function connect() {
    setNote(null);
    const provider = ethereumProvider();
    if (!provider) {
      setNote("No wallet found in this browser.");
      return;
    }
    setBusy(true);
    try {
      const accounts = accountList(await provider.request({ method: "eth_requestAccounts" }));
      if (accounts.length === 0) {
        setNote("The wallet was not accepted.");
        return;
      }
      const nextAddress = await checksum(accounts[0]);
      const chain = await ensureBase(provider);
      if (chain !== "ok") {
        setNote(chain === "rejected" ? "The wallet was not accepted." : "Switch this wallet to Base to sign in.");
        return;
      }
      await signIn(provider, nextAddress);
      openSession(nextAddress, true);
    } catch (error) {
      if (errorCode(error) === 4001) setNote("The wallet was not accepted.");
      else if (error instanceof SignInError) setNote(error.message);
      else setNote("The wallet could not be opened.");
    } finally {
      setBusy(false);
    }
  }

  async function run(agent: AgentId) {
    if (!session) return;
    setNote(null);
    setRunNote(null);
    setBusy(true);
    try {
      const response = await fetch(`/api/wallets/${agent}/run`, { method: "POST" });
      const body = (await response.json().catch(() => null)) as RunResponse | null;
      if (!response.ok) {
        setRunNote({ agent, text: body?.error ?? "The run could not finish." });
        return;
      }
      setRunNote({ agent, text: summarizeRun(body?.outcomes ?? []) });
    } catch {
      setRunNote({ agent, text: "Could not reach the server." });
    } finally {
      setBusy(false);
    }
  }

  function disconnect() {
    generation.current += 1;
    setSession(null);
    setNote(null);
    setRunNote(null);
    void signOut();
  }

  const balance = session ? usdcLine(session) : null;
  const value: SessionValue = {
    session,
    balance,
    busy,
    note,
    runNote,
    wrongChain: session ? !session.chainOk : false,
    connect,
    disconnect,
    run,
  };

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
