/**
 * Finds the browser wallets installed in this browser, so the visitor can pick one.
 *
 * `window.ethereum` holds only one wallet: whichever extension loaded last. With MetaMask and
 * another wallet installed, that is often not MetaMask. EIP-6963 has every wallet announce
 * itself with a name, an icon and its own provider, so each one can be offered by name.
 * Wallets that do not announce are still reachable through `window.ethereum`.
 */

export type Eip1193 = {
  request: (args: { method: string; params?: readonly unknown[] }) => Promise<unknown>;
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
};

export type WalletOption = {
  /** The wallet's reverse-DNS id (for example io.metamask), or LEGACY_ID for `window.ethereum`. */
  id: string;
  name: string;
  /** A data: image URI from the wallet, or null. */
  icon: string | null;
  provider: Eip1193;
};

/** The id saved when the visitor picks the wallet behind `window.ethereum`. */
export const LEGACY_ID = "injected";
const STORAGE_KEY = "stackr.wallet";
const ID_PATTERN = /^[A-Za-z0-9_.-]{1,100}$/;
const ICON_PATTERN = /^data:image\/(svg\+xml|png|jpeg|jpg|webp|gif)[;,]/i;

function isProvider(value: unknown): value is Eip1193 {
  return typeof value === "object" && value !== null && typeof (value as Eip1193).request === "function";
}

/** Reads one `eip6963:announceProvider` event detail. Anything malformed gives null. */
export function parseAnnouncement(detail: unknown): WalletOption | null {
  if (typeof detail !== "object" || detail === null) return null;
  const { info, provider } = detail as { info?: unknown; provider?: unknown };
  if (typeof info !== "object" || info === null || !isProvider(provider)) return null;
  const { rdns, name, icon } = info as { rdns?: unknown; name?: unknown; icon?: unknown };
  if (typeof rdns !== "string" || !ID_PATTERN.test(rdns) || rdns === LEGACY_ID) return null;
  const label = typeof name === "string" ? name.trim().slice(0, 60) : "";
  if (!label) return null;
  return {
    id: rdns,
    name: label,
    icon: typeof icon === "string" && ICON_PATTERN.test(icon) ? icon : null,
    provider,
  };
}

/** Adds an announced wallet. A wallet that announces again replaces its earlier entry. */
export function addWallet(list: readonly WalletOption[], wallet: WalletOption): WalletOption[] {
  const index = list.findIndex((item) => item.id === wallet.id);
  if (index === -1) return [...list, wallet];
  if (list[index].provider === wallet.provider && list[index].name === wallet.name && list[index].icon === wallet.icon) {
    return list as WalletOption[];
  }
  const next = [...list];
  next[index] = wallet;
  return next;
}

/**
 * The wallets to offer: every announced wallet, plus `window.ethereum` when it is a wallet
 * that did not announce itself.
 */
export function walletOptions(announced: readonly WalletOption[], legacy: Eip1193 | null): WalletOption[] {
  const options = [...announced];
  if (legacy && !announced.some((wallet) => wallet.provider === legacy)) {
    options.push({ id: LEGACY_ID, name: announced.length ? "Other browser wallet" : "Browser wallet", icon: null, provider: legacy });
  }
  return options;
}

/**
 * The provider to use for a saved choice. With no saved choice this is `window.ethereum`, as
 * before. A saved wallet that has not announced (yet) gives null, never a different wallet.
 */
export function resolveProvider(
  announced: readonly WalletOption[],
  legacy: Eip1193 | null,
  savedId: string | null,
): Eip1193 | null {
  if (!savedId || savedId === LEGACY_ID) return legacy;
  return announced.find((wallet) => wallet.id === savedId)?.provider ?? null;
}

// Browser side: one shared list, filled by announcements.

let announced: WalletOption[] = [];
const listeners = new Set<() => void>();
let started = false;
const NONE: WalletOption[] = [];

function onAnnounce(event: Event) {
  const wallet = parseAnnouncement((event as CustomEvent).detail);
  if (!wallet) return;
  const next = addWallet(announced, wallet);
  if (next === announced) return;
  announced = next;
  for (const listener of listeners) listener();
}

function start() {
  if (started || typeof window === "undefined") return;
  started = true;
  window.addEventListener("eip6963:announceProvider", onAnnounce);
  window.dispatchEvent(new Event("eip6963:requestProvider"));
}

/** For useSyncExternalStore. Starts listening for wallets on first use. */
export function subscribeWallets(listener: () => void): () => void {
  start();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function announcedWallets(): WalletOption[] {
  return announced;
}

export function serverWallets(): WalletOption[] {
  return NONE;
}

export function legacyProvider(): Eip1193 | null {
  if (typeof window === "undefined") return null;
  const candidate = (window as Window & { ethereum?: unknown }).ethereum;
  return isProvider(candidate) ? candidate : null;
}

export function savedWalletId(): string | null {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return value && (value === LEGACY_ID || ID_PATTERN.test(value)) ? value : null;
  } catch {
    return null;
  }
}

export function saveWalletId(id: string | null): void {
  try {
    if (id) window.localStorage.setItem(STORAGE_KEY, id);
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Private mode or storage off: the choice lasts until reload.
  }
}
