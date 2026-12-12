import { spawn } from "node:child_process";

// Production start for a host that keeps one process running (Railway, a VPS).
// It runs the built site (`next build` first) and the trading worker side by side,
// because both use the same SQLite file and a volume attaches to one service.
// If either stops, both stop and the process exits with an error, so the host restarts it.
// Run one copy per database: a second copy means a second worker on the same wallets.

const env = { ...process.env, NODE_ENV: process.env.NODE_ENV ?? "production" };
const port = process.env.PORT ?? "3000";
const graceMs = Number(process.env.STOP_GRACE_MS ?? 90_000);

const children = [
  spawn(process.execPath, ["node_modules/tsx/dist/cli.mjs", "worker/index.ts"], {
    stdio: "inherit",
    env,
  }),
  spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "0.0.0.0", "--port", port], {
    stdio: "inherit",
    env,
  }),
];

let exitCode = null;

// The first reason to stop decides the exit code: 0 when the host asked, 1 when a child died.
function stop(code) {
  if (exitCode === null) {
    exitCode = code;
    for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    // The worker finishes the wallet in progress first (a swap receipt can take up to 60s), then exits.
    // The host must allow at least this long between its stop signal and a forced kill.
    setTimeout(() => process.exit(exitCode), graceMs).unref();
  }
  if (children.every((child) => child.exitCode !== null || child.signalCode !== null)) process.exit(exitCode);
}

process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));

for (const child of children) {
  child.on("exit", (code, signal) => {
    // A child that stops on its own is a failure even with code 0: the site or the worker is gone.
    if (exitCode === null) console.error(`${child.spawnargs.slice(1, 3).join(" ")} stopped (${signal ?? `code ${code}`}), stopping the other.`);
    stop(1);
  });
}
