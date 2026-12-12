import { loadConfig } from "../lib/config";
import { requestStop } from "../lib/shutdown";
import { tick } from "./tick";

export function startWorker(): void {
  const state = globalThis as { stackrWorker?: boolean };
  if (state.stackrWorker) return;
  state.stackrWorker = true;

  const { tickMs } = loadConfig();
  const running = new Set<Promise<void>>();
  const run = () => {
    const current = tick().then(
      () => undefined,
      (error: unknown) => {
        console.error("tick failed", error);
      },
    );
    running.add(current);
    void current.finally(() => running.delete(current));
  };
  run();
  const timer = setInterval(run, tickMs);

  // On a redeploy or Ctrl-C: sign nothing new and start no new wallet, but let a swap already sent get
  // its receipt, fill and settled decision, and release its lock. A second signal exits at once.
  let stopping = false;
  const shutdown = () => {
    if (stopping) process.exit(1);
    stopping = true;
    clearInterval(timer);
    requestStop();
    if (running.size > 0) console.log("worker stopping: no new trades, waiting for the run in progress to settle");
    void Promise.allSettled([...running]).then(() => process.exit(0));
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}
