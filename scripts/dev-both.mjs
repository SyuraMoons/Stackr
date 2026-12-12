import { existsSync } from "node:fs";
import { spawn } from "node:child_process";

// Mainnet on :3000 and Base Sepolia on :3001, each with its own worker, database and Next build folder.
// The nav on either links to the same page on the other.

if (!existsSync(".env.sepolia")) {
  console.error(".env.sepolia is missing, so the testnet server cannot start. Run `npm run testnet deploy` first, or use `npm run dev` for mainnet only.");
  process.exit(1);
}

const children = [
  spawn(process.execPath, ["scripts/dev.mjs"], {
    stdio: "inherit",
    env: { ...process.env, PORT: process.env.PORT ?? "3000" },
  }),
  // --env-file sets the Sepolia values before Next reads .env.local, and Next never overwrites what is already set.
  spawn(process.execPath, ["--env-file=.env.sepolia", "scripts/dev.mjs"], {
    stdio: "inherit",
    env: { ...process.env, NEXT_DIST_DIR: ".next-sepolia", PORT: undefined },
  }),
];

function shutdown() {
  for (const child of children) child.kill("SIGTERM");
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

for (const child of children) {
  child.on("exit", (code) => {
    shutdown();
    process.exit(code ?? 0);
  });
}
