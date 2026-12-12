"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { BASE_CHAIN_ID, baseChainRequest, isChainId, walletChain, type ChainRequest, type WalletChain } from "@/lib/base";
import type { NetworkId } from "@/lib/config";
import type { AgentId } from "@/lib/agents";
import { formatAmount, truncateAddress } from "@/lib/format";
import { MAX_GAS_ETH_WEI, parseAmount } from "@/lib/fund";
import {
  announcedWallets,
  legacyProvider,
  resolveProvider,
  savedWalletId,
  saveWalletId,
  serverWallets,
  subscribeWallets,
  walletOptions,
  type Eip1193,
  type WalletOption,
} from "@/lib/walletDiscovery";

export type Session = {
  address: string;
  chainOk: boolean;
  usdc: string | null;
  usdcError: string | null;
};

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

function usdcLine(session: Session, chain: WalletChain): { text: string; numeric: boolean } {
  if (session.usdcError) return { text: session.usdcError, numeric: false };
  if (!session.chainOk) return { text: `Switch this wallet to ${chain.name}.`, numeric: false };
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

/** True when the server confirmed the login cookie is cleared. */
async function signOut(): Promise<boolean> {
  try {
    const response = await fetch("/api/auth/logout", { method: "POST" });
    return response.ok;
  } catch {
    return false;
  }
}

/** Asks the wallet to forget this site, so the next Connect shows the account picker. Wallets without it throw; that is fine. */
async function revokeWalletAccess(provider: Eip1193 | null): Promise<void> {
  if (!provider) return;
  try {
    await provider.request({ method: "wallet_revokePermissions", params: [{ eth_accounts: {} }] });
  } catch {
    // Not supported by this wallet.
  }
}

async function checksum(address: string): Promise<string> {
  const { getAddress } = await import("viem");
  return getAddress(address);
}

/** Reads through the wallet, so the wallet must already be on `chain`. */
async function readUsdc(provider: Eip1193, account: string, chain: WalletChain): Promise<string> {
  const { createPublicClient, custom, erc20Abi, formatUnits, getAddress } = await import("viem");
  const { base, baseSepolia } = await import("viem/chains");
  const client = createPublicClient({
    chain: chain.id === BASE_CHAIN_ID ? base : baseSepolia,
    transport: custom({
      request: (args) => provider.request(args),
    }),
  });
  const units = await client.readContract({
    address: getAddress(chain.usdc),
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [getAddress(account)],
  });
  return formatUnits(units, 6);
}

async function ensureChain(provider: Eip1193, target: ChainRequest): Promise<"ok" | "rejected" | "failed"> {
  const current = await provider.request({ method: "eth_chainId" });
  if (isChainId(current, Number.parseInt(target.chainId, 16))) return "ok";
  try {
    await provider.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: target.chainId }],
    });
    return "ok";
  } catch (error) {
    if (errorCode(error) === 4001) return "rejected";
    if (errorCode(error) !== 4902) return "failed";
  }
  try {
    await provider.request({
      method: "wallet_addEthereumChain",
      params: [target],
    });
    return "ok";
  } catch (error) {
    if (errorCode(error) === 4001) return "rejected";
    return "failed";
  }
}

/** What the Fund form gets back: each confirmed transfer's hash, and why it stopped if it did. */
export type FundResult = {
  hashes: string[];
  /** Broadcast but not yet confirmed when the wait ended: it may still land, so do not send again blind. */
  pending: string | null;
  error: string | null;
};

class FundError extends Error {}

/**
 * Sends USDC, then optionally a little ETH for gas, from the connected wallet to an agent wallet.
 * Each send re-checks the wallet's account and chain right before it, so a network switch made in the
 * wallet mid-way can never move mainnet money from the testnet page or the other way round.
 */
async function sendFunds(
  provider: Eip1193,
  owner: string,
  chain: WalletChain,
  agentAddress: string,
  usdcInput: string,
  ethInput: string,
  onStep: (text: string) => void,
): Promise<FundResult> {
  const viem = await import("viem");
  const { base, baseSepolia } = await import("viem/chains");
  const client = viem.createPublicClient({
    chain: chain.id === BASE_CHAIN_ID ? base : baseSepolia,
    transport: viem.custom({ request: (args) => provider.request(args) }),
  });
  const to = viem.getAddress(agentAddress);
  const from = viem.getAddress(owner);
  const usdcAddress = viem.getAddress(chain.usdc);
  const hashes: string[] = [];
  let pending: `0x${string}` | null = null;

  const guard = async () => {
    const accounts = accountList(await provider.request({ method: "eth_accounts" }));
    if (!accounts.some((account) => sameAddress(account, from))) {
      throw new FundError("The wallet is not on the signed-in account. Switch back to it and try again.");
    }
    const current = await provider.request({ method: "eth_chainId" });
    if (!isChainId(current, chain.id)) throw new FundError(`The wallet left ${chain.name}. Nothing more was sent.`);
  };

  const confirm = async (hash: `0x${string}`, what: string) => {
    pending = hash;
    onStep(`Waiting for the ${what} to confirm.`);
    const receipt = await client.waitForTransactionReceipt({ hash, timeout: 180_000 });
    pending = null;
    if (receipt.status !== "success") throw new FundError(`The ${what} failed on chain. Nothing was moved by it.`);
    hashes.push(hash);
  };

  try {
    const switched = await ensureChain(provider, chain.request);
    if (switched !== "ok") {
      return { hashes, pending, error: switched === "rejected" ? "The network switch was declined." : `Switch this wallet to ${chain.name}.` };
    }
    await guard();

    const usdcBalance = await client.readContract({ address: usdcAddress, abi: viem.erc20Abi, functionName: "balanceOf", args: [from] });
    const usdc = parseAmount(usdcInput, 6, {
      label: "USDC",
      optional: true,
      max: usdcBalance,
      maxText: `Your wallet holds ${viem.formatUnits(usdcBalance, 6)} USDC on ${chain.name}.`,
    });
    if (!usdc.ok) return { hashes, pending, error: usdc.error };
    const ethBalance = await client.getBalance({ address: from });
    const eth = parseAmount(ethInput, 18, {
      label: "ETH",
      optional: true,
      max: MAX_GAS_ETH_WEI < ethBalance ? MAX_GAS_ETH_WEI : ethBalance,
      maxText:
        ethBalance < MAX_GAS_ETH_WEI
          ? `Your wallet holds ${viem.formatEther(ethBalance)} ETH on ${chain.name}.`
          : "Send at most 0.01 ETH for gas.",
    });
    if (!eth.ok) return { hashes, pending, error: eth.error };
    if (usdc.units === 0n && eth.units === 0n) return { hashes, pending, error: "Enter USDC, ETH for gas, or both." };

    if (usdc.units > 0n) {
      onStep(`Approve the ${viem.formatUnits(usdc.units, 6)} USDC transfer in your wallet.`);
      await guard();
      const usdcHash = (await provider.request({
        method: "eth_sendTransaction",
        params: [
          {
            from,
            to: usdcAddress,
            data: viem.encodeFunctionData({ abi: viem.erc20Abi, functionName: "transfer", args: [to, usdc.units] }),
          },
        ],
      })) as `0x${string}`;
      await confirm(usdcHash, "USDC transfer");
    }

    if (eth.units > 0n) {
      onStep(`Approve the ${viem.formatEther(eth.units)} ETH gas transfer in your wallet.`);
      await guard();
      const ethHash = (await provider.request({
        method: "eth_sendTransaction",
        params: [{ from, to, value: viem.numberToHex(eth.units) }],
      })) as `0x${string}`;
      await confirm(ethHash, "gas transfer");
    }
    return { hashes, pending, error: null };
  } catch (error) {
    // A hash means the transfer was broadcast: it may still confirm, so sending again could pay twice.
    // `pending` is set inside `confirm`, which TypeScript cannot see from here.
    const inflight = pending as `0x${string}` | null;
    if (inflight) {
      return {
        hashes,
        pending: inflight,
        error: `Sent, but not confirmed yet (tx ${inflight.slice(0, 10)}…). Check it on the explorer before sending again.`,
      };
    }
    if (error instanceof FundError) return { hashes, pending, error: error.message };
    if (errorCode(error) === 4001) return { hashes, pending, error: "Declined in the wallet. Nothing more was sent." };
    console.error("fund failed", error);
    return { hashes, pending, error: "The wallet could not send it. Check the wallet and try again." };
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
  /** True when the wallet is on a chain other than this server's: Base on mainnet, Base Sepolia on testnet. */
  wrongChain: boolean;
  /** "Base" or "Base Sepolia": the chain the wallet should be on for this server. */
  chainName: string;
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
  /** Runs this agent once now, on the server, against the signed-in owner's agent wallet. */
  run: (agent: AgentId) => Promise<void>;
  /** Sends USDC (and optional ETH for gas) from the connected wallet to an agent wallet, after the wallet approves. */
  fund: (agentAddress: string, usdc: string, eth: string, onStep: (text: string) => void) => Promise<FundResult>;
  /** Asks the connected wallet to list a token, so a withdrawn stock shows up in it. Returns a plain sentence to show. */
  addToken: (symbol: string, address: string, decimals: number) => Promise<string>;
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
  network,
  children,
}: {
  initialAddress: string | null;
  /** This server's network. Sign-in is always on Base; the balance is read on this network. */
  network: NetworkId;
  children: ReactNode;
}) {
  const chain = useMemo(() => walletChain(network), [network]);
  const [session, setSession] = useState<Session | null>(() =>
    initialAddress ? blankSession(initialAddress) : null,
  );
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [runNote, setRunNote] = useState<{ agent: AgentId; text: string } | null>(null);
  const generation = useRef(0);
  const address = session?.address ?? null;

  // Which installed wallet this visitor uses. With no saved choice it is window.ethereum, as before.
  const announced = useSyncExternalStore(subscribeWallets, announcedWallets, serverWallets);
  const [walletId, setWalletId] = useState<string | null>(() => (typeof window === "undefined" ? null : savedWalletId()));
  const [legacyTick, setLegacyTick] = useState(0);
  const [choosing, setChoosing] = useState<WalletOption[] | null>(null);
  useEffect(() => {
    // Some wallets set window.ethereum after the page loads.
    const bump = () => setLegacyTick((tick) => tick + 1);
    window.addEventListener("ethereum#initialized", bump);
    return () => window.removeEventListener("ethereum#initialized", bump);
  }, []);
  const provider = useMemo(
    () => resolveProvider(announced, legacyProvider(), walletId),
    // legacyTick re-reads window.ethereum once a late wallet sets it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [announced, walletId, legacyTick],
  );

  const applyBalance = useCallback((nextAddress: string, chainOk: boolean, source: Eip1193 | null) => {
    const ticket = ++generation.current;
    setSession((current) =>
      current && sameAddress(current.address, nextAddress)
        ? { ...current, chainOk, usdc: null, usdcError: null }
        : current,
    );
    if (!chainOk) return;
    if (!source) {
      setSession((current) =>
        current && sameAddress(current.address, nextAddress)
          ? { ...current, usdcError: "No wallet found in this browser." }
          : current,
      );
      return;
    }
    void readUsdc(source, nextAddress, chain)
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
  }, [chain]);

  const openSession = useCallback(
    (nextAddress: string, chainOk: boolean, source: Eip1193) => {
      setSession(blankSession(nextAddress));
      applyBalance(nextAddress, chainOk, source);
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
          applyBalance(expected, isChainId(chainId, chain.id), provider);
        })
        .catch(() => {
          if (!cancelled) notConnected("Could not reach the wallet.");
        });
    };

    verify();
    return () => {
      cancelled = true;
      generation.current += 1;
    };
  }, [initialAddress, applyBalance, chain.id, provider]);

  useEffect(() => {
    if (!address || !provider?.on) return;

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
        void provider
          .request({ method: "eth_chainId" })
          .then((chainId) => applyBalance(address, isChainId(chainId, chain.id), provider))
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
      applyBalance(address, isChainId(value, chain.id), provider);
    };

    provider.on("accountsChanged", onAccounts);
    provider.on("chainChanged", onChain);
    return () => {
      provider.removeListener?.("accountsChanged", onAccounts);
      provider.removeListener?.("chainChanged", onChain);
    };
  }, [address, applyBalance, chain.id, provider]);

  /** Offers the installed wallets. With only one, it opens that one straight away. */
  async function connect() {
    setNote(null);
    // The live list, not this render's copy, so a wallet that announced a moment ago is offered too.
    const options = walletOptions(announcedWallets(), legacyProvider());
    if (options.length === 0) {
      setNote("No wallet found in this browser.");
      return;
    }
    if (options.length === 1) {
      await connectWith(options[0]);
      return;
    }
    setChoosing(options);
  }

  async function connectWith(option: WalletOption) {
    setChoosing(null);
    setNote(null);
    setWalletId(option.id);
    saveWalletId(option.id);
    const provider = option.provider;
    setBusy(true);
    try {
      const accounts = accountList(await provider.request({ method: "eth_requestAccounts" }));
      if (accounts.length === 0) {
        setNote("The wallet was not accepted.");
        return;
      }
      const nextAddress = await checksum(accounts[0]);
      // Sign-in is on Base on both servers, so smart-wallet signatures verify the same way.
      const onBase = await ensureChain(provider, baseChainRequest);
      if (onBase !== "ok") {
        setNote(onBase === "rejected" ? "The wallet was not accepted." : "Switch this wallet to Base to sign in.");
        return;
      }
      await signIn(provider, nextAddress);
      // On testnet the balance lives on Base Sepolia. Declining the switch keeps the sign-in; the nav then asks to switch.
      const onWalletChain = chain.id === BASE_CHAIN_ID ? "ok" : await ensureChain(provider, chain.request).catch(() => "failed" as const);
      openSession(nextAddress, onWalletChain === "ok", provider);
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

  async function fund(agentAddress: string, usdc: string, eth: string, onStep: (text: string) => void): Promise<FundResult> {
    if (!session) return { hashes: [], pending: null, error: "Sign in first." };
    if (!provider) return { hashes: [], pending: null, error: "No wallet found in this browser." };
    const result = await sendFunds(provider, session.address, chain, agentAddress, usdc, eth, onStep);
    const current = await provider.request({ method: "eth_chainId" }).catch(() => null);
    applyBalance(session.address, isChainId(current, chain.id), provider);
    return result;
  }

  async function addToken(symbol: string, address: string, decimals: number): Promise<string> {
    if (!provider) return "No wallet found in this browser.";
    try {
      const added = await provider.request({
        method: "wallet_watchAsset",
        // EIP-747 takes the object itself, not a list.
        params: { type: "ERC20", options: { address, symbol, decimals } } as never,
      });
      return added === false ? `${symbol} was not added. You can add it by pasting the contract address.` : `${symbol} is in your wallet's token list.`;
    } catch (error) {
      if (errorCode(error) === 4001) return `${symbol} was not added.`;
      return `Your wallet could not add ${symbol}. Paste the contract address to add it.`;
    }
  }

  async function disconnect() {
    generation.current += 1;
    setSession(null);
    setNote(null);
    setRunNote(null);
    setBusy(true);
    try {
      const [cleared] = await Promise.all([signOut(), revokeWalletAccess(provider)]);
      if (!cleared) setNote("Could not sign out on the server. Reload the page and disconnect again.");
    } finally {
      setBusy(false);
    }
  }

  const closePicker = useCallback(() => setChoosing(null), []);
  const balance = session ? usdcLine(session, chain) : null;
  const value: SessionValue = {
    session,
    balance,
    busy,
    note,
    runNote,
    wrongChain: session ? !session.chainOk : false,
    chainName: chain.name,
    connect,
    disconnect,
    run,
    fund,
    addToken,
  };

  return (
    <SessionContext.Provider value={value}>
      {children}
      {choosing ? (
        <WalletPicker options={choosing} onPick={(option) => void connectWith(option)} onClose={closePicker} />
      ) : null}
    </SessionContext.Provider>
  );
}

/** Lists the installed wallets so the visitor picks one, instead of whichever owns window.ethereum. */
function WalletPicker({
  options,
  onPick,
  onClose,
}: {
  options: WalletOption[];
  onPick: (option: WalletOption) => void;
  onClose: () => void;
}) {
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    first.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      opener?.focus();
    };
  }, [onClose]);

  return (
    <div className="picker-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="picker card" role="dialog" aria-modal="true" aria-labelledby="picker-title">
        <h2 id="picker-title" className="picker-title">
          Choose a wallet
        </h2>
        <ul className="picker-list">
          {options.map((option, index) => (
            <li key={option.id}>
              <button
                type="button"
                className="picker-option"
                ref={index === 0 ? first : undefined}
                onClick={() => onPick(option)}
              >
                {option.icon ? (
                  // A data: URI from the wallet itself. An <img> never runs script inside an SVG.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={option.icon} alt="" width={28} height={28} />
                ) : (
                  <span className="picker-icon-blank" aria-hidden="true" />
                )}
                <span>{option.name}</span>
              </button>
            </li>
          ))}
        </ul>
        <button type="button" className="action action-quiet picker-cancel" onClick={onClose}>
          Cancel
        </button>
      </div>
    </div>
  );
}
