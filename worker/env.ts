import { loadEnvConfig } from "@next/env";

// The worker runs under plain tsx, which does not read .env.local. Next does, so load it the same way.
loadEnvConfig(process.cwd());
