import { loadConfig } from "../lib/config";
import { tick } from "./tick";

export function startWorker(): void {
  const state = globalThis as { stackrWorker?: boolean };
  if (state.stackrWorker) return;
  state.stackrWorker = true;

  const { tickMs } = loadConfig();
  const run = () => {
    tick().catch((error: unknown) => {
      console.error("tick failed", error);
    });
  };
  run();
  setInterval(run, tickMs);
}
