/** Sent when an agent wallet's money or state moved (fund, run, start, stop, withdraw), so every panel on the page rereads. */
export const WALLET_CHANGED = "stackr:wallet-changed";

export function announceChange(agent: "gap" | "research") {
  window.dispatchEvent(new CustomEvent(WALLET_CHANGED, { detail: agent }));
}

/** Calls `onChange` whenever `agent`'s wallet changes. Returns the cleanup. */
export function onWalletChange(agent: "gap" | "research", onChange: () => void): () => void {
  const listener = (event: Event) => {
    if ((event as CustomEvent).detail === agent) onChange();
  };
  window.addEventListener(WALLET_CHANGED, listener);
  return () => window.removeEventListener(WALLET_CHANGED, listener);
}
